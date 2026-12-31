// The bot service: the only writer of the ledger. It records, schedules, checks and merges. It never calls a model.
//
// Every request changes the ledger in one synchronous transaction. `pump()` then compares the ledger with the outside
// world (Herdr panes, connected Pi sessions, Git) and does what is missing. After a crash the next pump continues.
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addWorktree, branchExists, branchHead, checkoutOf, fastForward, git, head, isAncestor, mergeBase, numstat, openRepository, rebasing, removeWorktree, trackedChanges, uncommitted, untracked, withCheckout } from "./git.mjs";
import { NO_PUSH_ENV, noRealCheck, notACheck } from "./guard.mjs";
import { Herdr } from "./herdr.mjs";
import { Ledger } from "./ledger.mjs";
import { findReview } from "./review.mjs";
import { createProject, expand, isOwn, nestedRepositories, nestedWork, usualPlace } from "./projects.mjs";
import { listen, Peer, refuse, RpcError } from "./rpc.mjs";
import { run } from "./run.mjs";
import { NEEDS_SANDBOX, runCheckScript, sandboxArgs, sandboxWorks } from "./sandbox.mjs";
import * as say from "./texts.mjs";
import { Transcript } from "./transcript.mjs";
import { nextRun, parseWhen } from "./when.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const MINUTE = 60_000;
const CHECK_TIMEOUT = 20 * MINUTE;
const COMMAND_TIMEOUT = 10 * MINUTE;
/** A partner that shows no activity this long is stuck. */
const SILENT_LIMIT = 30 * MINUTE;
/** A partner that sits idle or blocked this long without a report is stuck. */
const IDLE_LIMIT = 3 * MINUTE;
const AUTO_RETURN_LIMIT = 5;
/** How often one merge starts over because main moved during its check. */
const MERGE_ATTEMPTS = 5;
const DOING_INTERVAL = 3000;
const VERSION = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")).version;
const BUSY = "('running','reviewing')";
const LIVE = new Set(["queued", "running", "reviewing", "awaiting_user", "awaiting_merge", "unconfirmed"]);
const BOT_TOOLS = { main: ["project_list", "project_add", "task_list", "task_dispatch", "task_reply", "task_judge", "ask_user", "task_stop", "schedule_set", "rule_set"], conversation: ["project_list", "task_list", "task_reply", "task_judge", "ask_user", "task_stop"] };
const json = (text, fallback) => text ? JSON.parse(text) : fallback;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const need = (value, message) => { if (!value) throw refuse(message); return value; };
const text = (value, name) => { if (typeof value !== "string" || !value.trim()) throw new RpcError(-32602, `${name} 不能为空`); return value.trim(); };

class BranchGone extends Error {
	constructor(branch) { super(`任务分支 ${branch} 已经不在了。恢复这个分支，或者停下任务重新派。`); }
}

export class BotService {
	constructor({ home, config, session }) {
		this.home = home;
		this.config = config;
		mkdirSync(join(home, "tasks"), { recursive: true, mode: 0o700 });
		mkdirSync(join(home, "home", ".pi"), { recursive: true, mode: 0o700 });
		this.db = new Ledger(join(home, "ledger.db"));
		this.herdr = new Herdr(session);
		this.links = new Map(); // agent id -> { peer, busy, idleSince, activeAt, wake }
		this.watchers = new Set();
		this.waiters = new Set(); // phones waiting for the next change
		this.chatRevision = 0;
		this.transcripts = new Map();
		this.repairs = new Map(); // agent id -> recent restart times
		this.jobs = new Set(); // running side effects, by key
		this.holds = new Map(); // decision id -> resolve functions of blocked commands
	}

	// ---- start and stop ----
	async start() {
		// The rules of the bot. Pi loads this file for the main conversation; task conversations get it as an argument.
		writeFileSync(join(this.home, "home", "AGENTS.md"), readFileSync(join(PACKAGE, "prompts", "bot.md"), "utf8"));
		const settings = join(this.home, "home", ".pi", "settings.json");
		if (!existsSync(settings)) writeFileSync(settings, `${JSON.stringify({ compaction: { keepRecentTokens: 8000 } }, null, 2)}\n`);
		this.canSandbox = await sandboxWorks();
		if (!this.canSandbox) console.error(NEEDS_SANDBOX);
		for (const item of this.config.projects ?? []) {
			const project = typeof item === "string" ? { dir: item } : item, dir = expand(project.dir);
			const known = this.db.get("SELECT 1 FROM projects WHERE dir=?", dir);
			if (!known) await this.addProject({ name: basename(dir), ...project, dir }).catch((error) => console.error(`项目 ${dir}：${error.message}`));
		}
		await this.herdr.ensureServer();
		if (!this.db.get("SELECT 1 FROM agents WHERE role='main'")) this.newAgent({ role: "main", state: "open" });
		// A confirmed command that was running when the service died is reported, never repeated.
		for (const row of this.db.all("SELECT * FROM decisions WHERE kind='confirm' AND json_extract(source,'$.execute')='started'")) {
			const source = JSON.parse(row.source);
			this.db.tx(() => this.confirmDone(this.task(row.task_id), row, source, `bot 服务在执行时停了，不确定有没有做完，不会自动再执行：${source.command}`));
		}
		this.agentServer = await listen(join(this.home, "agents.sock"), (socket) => this.agentPeer(socket));
		this.server = await listen(join(this.home, "bot.sock"), (socket) => {
			const peer = new Peer(socket, (method, params, from) => this.phone(method, params, from));
			socket.on("close", () => this.watchers.delete(peer));
		});
		this.timer = setInterval(() => this.pump(), 1000);
		this.clock = setInterval(() => this.tick(), 500);
		this.watchdog = setInterval(() => void this.job("watch", () => this.watchPartners()), 30_000);
		this.pump();
	}
	stop() {
		this.stopped = true;
		for (const timer of [this.timer, this.clock, this.watchdog]) clearInterval(timer);
		this.server?.close();
		this.agentServer?.close();
		this.db.close();
	}

	// ---- reading the ledger ----
	task(id) { return need(this.db.get("SELECT * FROM tasks WHERE id=?", Number(id)), `没有任务 #${id}`); }
	project(name) { return this.db.get("SELECT * FROM projects WHERE name=?", name); }
	steps(id) { return this.db.all("SELECT * FROM steps WHERE task_id=? ORDER BY idx", id); }
	partner(task) { return this.db.get("SELECT * FROM agents WHERE role='partner' AND task_id=? AND phase=? ORDER BY id DESC", task.id, task.phase); }
	mainAgent() { return this.db.get("SELECT * FROM agents WHERE role='main'"); }
	/** Connected, and Herdr has seen that its terminal takes input. */
	mainReady() { const { id } = this.mainAgent(); return this.links.has(id) && !this.jobs.has(`agent-${id}`); }
	conversation(task) { return task.big ? this.db.get("SELECT * FROM agents WHERE role='conversation' AND task_id=?", task.id) ?? this.mainAgent() : this.mainAgent(); }
	rules() { return this.db.all("SELECT id, text FROM rules ORDER BY id"); }
	report(row) { return row && { ...row, payload: JSON.parse(row.payload), evidence: JSON.parse(row.evidence) }; }
	waitingReport(task) { return this.report(this.db.get("SELECT * FROM reports WHERE task_id=? AND state='waiting' ORDER BY id DESC", task.id)); }
	pending(task, kind) { return this.db.all("SELECT * FROM decisions WHERE task_id=? AND status='pending' AND kind=? ORDER BY id", task.id, kind); }
	decided(task) { return this.db.all("SELECT question, answer, options, by_whom FROM decisions WHERE task_id=? AND status='answered' AND kind='choice' ORDER BY id", task.id).map((row) => ({ question: row.question, answer: this.answerLabel(row), by: row.by_whom })); }
	answerLabel(row) { return json(row.options, []).find((option) => option.id === row.answer)?.label ?? row.answer; }

	decisionView(row) {
		return { id: row.id, taskId: row.task_id, kind: row.kind, question: row.question, options: json(row.options, []), recommended: row.recommended, reason: row.reason, by: row.by_whom, status: row.status, answer: row.answer, answerLabel: this.answerLabel(row), system: !!JSON.parse(row.source).type, createdAt: row.created_at, answeredAt: row.answered_at };
	}
	/** What a working partner does right now. Only in memory: after a restart the next tool call tells it again. */
	doing(partner) { const link = partner?.state === "open" ? this.links.get(partner.id) : undefined; return link?.busy ? link.doing || "正在想" : link?.waiting ? "在等审查或后台命令" : null; }
	/** The phone names the report the user looked at. A newer one needs a look first. */
	sameReport(id, seen) {
		if (seen === undefined) return;
		const last = this.db.get("SELECT MAX(id) AS id FROM reports WHERE task_id=? AND kind='report'", this.task(id).id).id;
		need(last === seen, "这个任务刚有了新的汇报，看过再定");
	}
	taskView(row) {
		const partner = this.db.get("SELECT * FROM agents WHERE role='partner' AND task_id=? ORDER BY phase=? DESC, id DESC", row.id, row.phase);
		const reports = this.db.all("SELECT * FROM reports WHERE task_id=? AND kind='report' ORDER BY id", row.id).map((item) => this.report(item));
		const evidence = reports.at(-1)?.evidence ?? {};
		return {
			id: row.id, title: row.title, goal: row.goal, status: row.status, project: row.project, branch: row.branch, worktree: row.worktree,
			readonly: !!row.readonly, conversation: this.conversation(row).session_file, partnerSession: partner?.session_file ?? null,
			paneId: partner?.state === "open" ? partner.pane_id : null, doing: this.doing(partner), returns: row.returns,
			steps: this.steps(row.id).map((step) => ({ index: step.idx + 1, text: step.text, status: step.status, result: step.result })),
			reports: reports.map((item) => ({ id: item.id, ...item.payload, at: item.created_at, final: !!row.big && item.phase === this.steps(row.id).length })),
			decisions: this.db.all("SELECT * FROM decisions WHERE task_id=? ORDER BY id", row.id).map((item) => this.decisionView(item)),
			diff: JSON.parse(row.diff), bot: row.bot, notice: row.notice, merging: !!row.merge_requested, base: this.project(row.project)?.base ?? "main",
			big: !!row.big, finalReview: !!row.big && row.phase === this.steps(row.id).length, check: reports.findLast((item) => item.evidence.check)?.evidence.check ?? null, review: evidence.review ?? null, repos: (evidence.repos ?? []).map(({ path, branch, commits, pushed }) => ({ path, branch, commits, pushed })),
			messages: this.db.all("SELECT text, created_at FROM outbox WHERE task_id=? AND kind='user' ORDER BY id", row.id).map((item) => ({ text: json(item.text).words, at: item.created_at })),
			createdAt: row.created_at, updatedAt: row.updated_at,
		};
	}

	// ---- small writes ----
	event(type, { taskId = null, decisionId = null, ...data } = {}) {
		const seq = this.db.insert("events", { type, task_id: taskId, decision_id: decisionId, data, at: Date.now() });
		this.unsent = true;
		queueMicrotask(() => this.flushEvents());
		return seq;
	}
	flushEvents() {
		if (!this.unsent || this.stopped) return;
		this.unsent = false;
		for (const peer of this.watchers) this.sendEvents(peer);
		this.wakePhones();
	}
	wakePhones() { for (const wake of [...this.waiters]) wake(); }
	/** The main or a task conversation has something new to read. */
	chatChanged() { this.chatRevision++; this.wakePhones(); }
	/** Partners call many tools. A phone hears about it at most every few seconds, and then reads the latest. */
	doingChanged() { this.doingTimer ??= setTimeout(() => { this.doingTimer = undefined; if (!this.stopped) this.chatChanged(); }, DOING_INTERVAL).unref(); }
	lastSeq() { return this.db.get("SELECT COALESCE(MAX(seq),0) AS seq FROM events").seq; }
	sendEvents(peer) {
		for (const row of this.db.all("SELECT * FROM events WHERE seq>? ORDER BY seq", peer.seq)) {
			peer.notify("event", eventView(row));
			peer.seq = row.seq;
		}
	}
	setTask(id, fields) {
		this.db.update("tasks", id, { ...fields, updated_at: Date.now() });
		this.event("task", { taskId: id, ...(fields.status ? { status: fields.status } : {}) });
	}
	newAgent({ role, taskId = null, phase = null, state = "closed" }) {
		return this.db.insert("agents", { role, task_id: taskId, phase, session_id: randomUUID(), token: randomBytes(24).toString("hex"), state, created_at: Date.now() });
	}
	/** Queues text for a conversation. `kind`: wake (one at a time), user (goes first), partner, note (no reply needed). */
	send(agent, kind, body, { taskId = null, reportId = null, dedupe = null } = {}) {
		return this.db.insert("outbox", { agent_id: agent.id, kind, text: body, task_id: taskId, report_id: reportId, dedupe, created_at: Date.now() });
	}
	decide(task, fields) {
		const id = this.db.insert("decisions", { task_id: task?.id ?? null, kind: "choice", status: "pending", by_whom: "user", created_at: Date.now(), ...fields });
		this.event("decision", { taskId: task?.id ?? null, decisionId: id });
		return id;
	}
	remember(rule) {
		if (this.db.run("INSERT OR IGNORE INTO rules(text, created_at) VALUES(?,?)", rule, Date.now()).changes) this.event("rule");
		this.pushRules();
	}
	pushRules() { for (const [id, link] of this.links) if (this.agent(id).role !== "partner") link.peer.notify("rules", { rules: this.rules() }); }
	agent(id) { return this.db.get("SELECT * FROM agents WHERE id=?", id); }

	// ---- task state ----
	slots() {
		return this.db.get(`SELECT COUNT(*) AS n FROM tasks WHERE status IN ${BUSY} OR (status='awaiting_user' AND EXISTS(SELECT 1 FROM decisions WHERE task_id=tasks.id AND kind='confirm' AND status='pending'))`).n;
	}
	/** Gives the partner more to do. The task waits in the queue when every slot is taken. */
	activate(task, body, { round = false } = {}) {
		let phase = task.phase;
		if (task.big && phase === this.steps(task.id).length && body.fix) {
			// The final reviewer is read-only, so the partner of the last step makes the change.
			phase--;
			this.db.run("UPDATE steps SET status='running' WHERE task_id=? AND idx=?", task.id, phase);
			this.closeAgent(this.partner(task));
		}
		const current = this.partner({ ...task, phase });
		this.send(current, "partner", body.text, { taskId: task.id });
		this.db.run("UPDATE reports SET state='handled' WHERE task_id=? AND state IN ('waiting','checking')", task.id);
		this.setTask(task.id, { status: "queued", queued_at: Date.now(), phase, notice: null, merge_requested: null, ...(round ? { round_at: Date.now(), auto_returns: 0 } : {}) });
		this.fillSlots();
	}
	fillSlots() {
		for (let free = this.config.maxPartners - this.slots(); free > 0; free--) {
			const next = this.db.get("SELECT * FROM tasks WHERE status='queued' ORDER BY queued_at, id");
			if (!next || !this.roomFor(next)) return;
			this.setTask(next.id, { status: "running", queued_at: null });
			const partner = this.partner(next);
			this.db.update("agents", partner.id, { state: "open" });
			const link = this.links.get(partner.id);
			if (link) link.activeAt = Date.now();
		}
	}
	/** Keeps live partner terminals within maxPartners. An idle one that waits for the user is closed; its session reopens later. */
	roomFor(task) {
		const live = this.db.all("SELECT * FROM agents WHERE role='partner' AND (state='open' OR pane_id IS NOT NULL)");
		if (live.some((agent) => agent.id === this.partner(task).id) || live.length < this.config.maxPartners) return true;
		// One is already on its way out; the pump that follows its close comes back here.
		if (live.some((agent) => agent.state === "closed")) return false;
		const idle = live.find((agent) => ["awaiting_user", "awaiting_merge", "unconfirmed"].includes(this.task(agent.task_id).status) && !this.pending({ id: agent.task_id }, "confirm").length && !this.links.get(agent.id)?.busy);
		this.closeAgent(idle);
		return false;
	}
	/** Opens a partner's terminal for the user, within the same limit. False while another one still has to close. */
	openTerminal(id) {
		const task = this.task(id), partner = this.partner(task);
		need(LIVE.has(task.status), `任务 #${id} 已经结束，终端不再打开`);
		if (partner.state === "open") return true;
		need(partner.started, `任务 #${id} 还在排队，伙伴还没开始`);
		if (this.roomFor(task)) { this.db.update("agents", partner.id, { state: "open" }); return true; }
		const closing = this.db.get("SELECT 1 FROM agents WHERE role='partner' AND state='closed' AND pane_id IS NOT NULL");
		need(closing, `已经有 ${this.config.maxPartners} 个伙伴在干活，等一个空下来再打开`);
		return false;
	}
	sendBack(task, reason) { this.activate(task, { text: say.returned(reason), fix: true }, { round: true }); }
	autoReturn(task, reason, detail) {
		if (task.auto_returns + 1 >= AUTO_RETURN_LIMIT) {
			this.db.run("UPDATE reports SET state='handled' WHERE task_id=? AND state='checking'", task.id);
			this.stuck(task, `自动退回了 ${AUTO_RETURN_LIMIT} 次仍不行：${reason}`);
			return;
		}
		this.db.update("tasks", task.id, { auto_returns: task.auto_returns + 1 });
		this.activate(task, { text: say.returned(detail ? `${reason}\n${detail}` : reason) });
	}
	/** The bot has to look into it. The task keeps its branch and session. */
	stuck(task, why) {
		const file = this.partner(task)?.session_file;
		this.setTask(task.id, { status: "unconfirmed", notice: why });
		this.send(this.conversation(task), "wake", say.stuckWake(task, why, file && this.transcript(file).lastAssistant()?.slice(-1500)), { taskId: task.id });
		this.fillSlots();
	}
	transcript(file) {
		if (!this.transcripts.has(file)) this.transcripts.set(file, new Transcript(file));
		return this.transcripts.get(file);
	}
	closeAgent(agent) { if (agent && agent.state !== "closed") this.db.update("agents", agent.id, { state: "closed" }); }
	/** The task is over for the bot: close its conversations and leave one line in the main one. */
	finish(task, how) {
		for (const agent of this.db.all("SELECT * FROM agents WHERE task_id=?", task.id)) this.closeAgent(agent);
		this.send(this.mainAgent(), "note", say.finishedNote(task, how), { taskId: task.id });
		this.fillSlots();
	}
	startStep(task, index) {
		const steps = this.steps(task.id), project = this.project(task.project);
		this.newAgent({ role: "partner", taskId: task.id, phase: index });
		const reports = this.db.all("SELECT * FROM reports WHERE task_id=? AND kind='report' ORDER BY id", task.id).map((row) => this.report(row));
		const last = (phase) => reports.findLast((report) => report.phase === phase)?.payload;
		if (index === steps.length) {
			const results = steps.map((step) => `${step.idx + 1}. ${step.text}：${step.result ?? ""}`).join("\n");
			return this.activate({ ...task, phase: index }, { text: say.finalReviewText(task, project, results) }, { round: true });
		}
		this.db.run("UPDATE steps SET status='running' WHERE task_id=? AND idx=?", task.id, index);
		this.activate({ ...task, phase: index }, { text: say.dispatchText(task, project, { step: steps[index], count: steps.length, handoff: index > 0 && last(index - 1)?.handoff, prepare: index === 0 && this.prepare(task, project), history: steps.slice(0, index).map((step) => `- ${step.text}：${step.result ?? ""}`).join("\n") }) }, { round: true });
	}
	/** Where the work is that lies in repositories inside the project, for the user. */
	innerWork(task) {
		const repos = this.lastReport(task)?.evidence.repos;
		return repos?.length ? `改动在这些仓库的分支上：\n${repos.map((repo) => `${repo.path}：${repo.branch || repo.to.slice(0, 10)}${repo.pushed ? "，已推送" : "，还没推送"}`).join("\n")}\n目录保留在 ${task.worktree}` : null;
	}
	pass(task, report) {
		this.db.update("reports", report.id, { state: "handled" });
		this.closeAgent(this.partner(task));
		const steps = this.steps(task.id);
		if (task.big && task.phase < steps.length) {
			this.db.run("UPDATE steps SET status='passed', result=? WHERE task_id=? AND idx=?", report.payload.summary, task.id, task.phase);
			return this.startStep(task, task.phase + 1);
		}
		if (task.readonly) { this.setTask(task.id, { status: "done", notice: null }); this.finish(task, "已完成"); }
		else {
			// Work in repositories inside the project has nothing to merge here. It stays on their branches, and the directory stays too.
			const where = this.innerWork(task), merges = JSON.parse(this.task(task.id).diff).files > 0;
			if (where && !merges) { this.setTask(task.id, { status: "done", notice: where }); this.finish(task, "已完成"); }
			else { this.setTask(task.id, { status: "awaiting_merge", notice: where }); this.fillSlots(); }
		}
	}
	giveBack(task, reason) {
		if (task.returns < task.return_limit) {
			this.db.update("tasks", task.id, { returns: task.returns + 1 });
			return this.sendBack(task, reason);
		}
		this.setTask(task.id, { status: "awaiting_user" });
		this.decide(task, {
			question: `「${task.title}」已经退回 ${task.returns} 次，还是没通过。怎么办？`,
			options: [{ id: "again", label: "再退回一次", detail: `理由：${reason}` }, { id: "accept", label: "就这样，算通过" }, { id: "stop", label: "停下这个任务", detail: "分支保留" }],
			recommended: "again", reason, source: { type: "limit", reason },
		});
		this.fillSlots();
	}
	stopTask(task) {
		if (!LIVE.has(task.status)) return;
		for (const row of this.db.all("SELECT * FROM decisions WHERE task_id=? AND status='pending'", task.id)) this.settleDecision(row, "任务已停下");
		this.db.run("UPDATE outbox SET state='dropped' WHERE state='pending' AND task_id=?", task.id);
		this.db.run("UPDATE reports SET state='handled' WHERE task_id=?", task.id);
		this.setTask(task.id, { status: "stopped", queued_at: null, merge_requested: null, notice: null });
		this.finish(task, `已停下，分支 ${task.branch ?? "（只读，没有分支）"} 保留`);
	}
	settleDecision(row, answer) {
		this.db.update("decisions", row.id, { status: "answered", answer, answered_at: Date.now() });
		this.event("decision", { taskId: row.task_id, decisionId: row.id });
		this.release(row.id, `没有执行：${answer}`);
	}
	release(decisionId, message) {
		const waiting = this.holds.get(decisionId);
		this.holds.delete(decisionId);
		for (const resolve of waiting ?? []) resolve(message);
		return !!waiting;
	}

	// ---- requests from the phone (bot.sock) ----
	async phone(method, params, peer) {
		const handler = Object.hasOwn(PHONE, method) ? PHONE[method] : undefined;
		if (!handler) throw new RpcError(-32601, `没有方法 ${method}`);
		if (typeof params !== "object" || Array.isArray(params)) throw new RpcError(-32602, "params 要是对象");
		try { return await handler.call(this, params, peer); } finally { this.pump(); }
	}
	saveProject({ name, dir, store, base, own, aliases = [], check = null, setup = null }) {
		const known = this.project(name), command = check || known?.check_cmd || null;
		this.db.run("INSERT INTO projects(name, dir, store, aliases, check_cmd, setup_cmd, check_by, own, base) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET dir=excluded.dir, store=excluded.store, aliases=excluded.aliases, check_cmd=excluded.check_cmd, setup_cmd=excluded.setup_cmd, check_by=excluded.check_by, check_since=CASE WHEN excluded.check_by='user' THEN NULL ELSE check_since END, own=excluded.own, base=excluded.base",
			name, dir, store, JSON.stringify(aliases), command, setup || null, check ? "user" : known?.check_by ?? null, own ? 1 : 0, base);
		this.event("project");
		return projectView(this.project(name));
	}
	async addProject({ name, dir, aliases = [], check = null, setup = null }) {
		const { root, store, base } = await openRepository(text(dir, "dir")).catch((error) => { throw refuse(`${dir} 不是能用的 Git 仓库：${error.message}`); });
		await head(root).catch(() => { throw refuse(`${root} 还没有提交`); });
		const known = this.project(text(name, "name"));
		need(!known || known.store === store || !this.db.all("SELECT status FROM tasks WHERE project=?", known.name).some((task) => LIVE.has(task.status)), `${name} 还有没结束的任务，不能换成另一个仓库`);
		return this.saveProject({ name: name.trim(), dir: root, store, base, own: await isOwn(root), aliases, check, setup });
	}
	requestMerge(id) {
		const task = this.task(id);
		if (task.status === "merged") return task;
		need(task.status === "awaiting_merge", `任务 #${id} 现在是“${say.statusName(task.status)}”，不能合入`);
		if (!task.merge_requested) this.setTask(task.id, { merge_requested: Date.now(), notice: null });
		return this.task(id);
	}
	answer({ id, option, text: words, always }) {
		const row = need(this.db.get("SELECT * FROM decisions WHERE id=?", Number(id)), `没有决定 ${id}`);
		need(row.status === "pending", "这件事已经定了");
		const options = json(row.options, []), source = JSON.parse(row.source);
		const chosen = option === undefined ? undefined : need(options.find((item) => item.id === option), `没有选项 ${option}`);
		if (!chosen) text(words, "option 或 text");
		if (row.kind === "confirm" && !chosen) throw new RpcError(-32602, "确认卡片只能选 allow 或 deny");
		const task = row.task_id ? this.task(row.task_id) : undefined;
		const reply = chosen ? chosen.label : words.trim();
		this.db.update("decisions", row.id, { status: "answered", answer: chosen ? chosen.id : reply, answered_at: Date.now() });
		this.event("decision", { taskId: row.task_id, decisionId: row.id });
		if (always) this.remember(`${row.question} → ${reply}`);
		if (row.kind === "confirm") {
			this.db.update("decisions", row.id, { source: { ...source, execute: chosen.id === "allow" ? "wanted" : "denied" } });
			if (chosen.id === "deny") this.confirmDone(task, row, source, `用户拒绝了，没有执行：${source.command}`);
		} else if (source.type === "error" && chosen?.id === "retry") {
			this.db.update("outbox", source.outboxId, { state: "pending" });
			this.setTask(task.id, { status: source.status, notice: null });
		} else if (chosen?.id === "stop" && source.type) this.stopTask(task);
		else if (source.type === "limit" && chosen?.id === "accept") this.pass(task, this.lastReport(task));
		else if (source.type === "limit" && chosen?.id === "again") {
			this.db.update("tasks", task.id, { returns: task.returns + 1, return_limit: task.returns + 1 });
			this.sendBack(this.task(task.id), source.reason);
		} else if (source.type === "judge" && chosen?.id === "pass") this.pass(task, this.lastReport(task));
		else if (task && LIVE.has(task.status)) this.activate(task, { text: `用户决定了：${chosen ? [chosen.label, chosen.detail].filter(Boolean).join("。") : reply}\n\n问题是：${row.question}\n按这个继续，做完用 task_report 汇报。`, fix: true });
		return this.db.get("SELECT * FROM decisions WHERE id=?", row.id);
	}
	lastReport(task) { return this.report(this.db.get("SELECT * FROM reports WHERE task_id=? AND kind='report' ORDER BY id DESC", task.id)); }
	/** The command ran or was refused. A partner still waiting on it gets the result as its tool result. */
	confirmDone(task, row, source, message) {
		this.db.update("decisions", row.id, { source: { ...JSON.parse(this.db.get("SELECT source FROM decisions WHERE id=?", row.id).source), ...(source.execute ? { execute: "done" } : {}), result: message } });
		const status = this.task(task.id).status;
		if (status === "awaiting_user" && !this.pending(task, "confirm").length) this.setTask(task.id, { status: this.pending(task, "choice").length ? "awaiting_user" : source.status, notice: null });
		if (this.release(row.id, message)) return;
		if (["running", "reviewing"].includes(this.task(task.id).status)) this.send(this.partner(task), "partner", message, { taskId: task.id });
		else this.setTask(task.id, { notice: message.slice(0, 300) });
	}
	overturn({ id, text: words }) {
		const row = need(this.db.get("SELECT * FROM decisions WHERE id=?", Number(id)), `没有决定 ${id}`);
		need(row.by_whom === "bot" && row.status === "answered", "只能推翻 bot 定的事，而且只能推翻一次");
		const task = this.task(row.task_id);
		need(LIVE.has(task.status), `任务 #${task.id} 已经结束，不能再推翻`);
		text(words, "text");
		this.db.update("decisions", row.id, { status: "overturned", answered_at: Date.now() });
		this.event("decision", { taskId: task.id, decisionId: row.id });
		this.sendBack(task, `用户推翻了“${row.question}”，改成：${words.trim()}`);
		return this.db.get("SELECT * FROM decisions WHERE id=?", row.id);
	}
	chat({ task: id, limit = 200 }) {
		const task = id ? this.task(id) : undefined;
		const agent = task ? this.conversation(task) : this.mainAgent();
		// A task conversation starts as a copy of the main one; show only what came after the fork. A small task has no conversation of its own.
		const own = agent.role === "conversation";
		const copied = own ? new Set(this.transcript(this.mainAgent().session_file).refresh().map((item) => item.id)) : new Set();
		const messages = agent.session_file && (!task || own) ? this.transcript(agent.session_file).refresh().filter((item) => !copied.has(item.id)).slice(-limit) : [];
		const forwards = this.db.all("SELECT * FROM events WHERE type='forwarded' AND (? IS NULL OR task_id=?) ORDER BY seq DESC LIMIT 50", task?.id ?? null, task?.id ?? null).reverse().map((row) => ({ taskId: row.task_id, title: json(row.data, {}).title, at: row.at }));
		const waiting = task ? [] : this.db.all("SELECT text, created_at FROM outbox WHERE agent_id=? AND kind='said' AND state IN ('pending','sent')", agent.id).map((row) => ({ id: `waiting-${row.created_at}`, role: "user", text: row.text, at: row.created_at }));
		return { messages: [...messages, ...waiting], forwards, busy: !!this.links.get(agent.id)?.busy };
	}

	// ---- requests from Pi sessions (agents.sock) ----
	agentPeer(socket) {
		let agentId;
		const peer = new Peer(socket, async (method, params) => {
			if (method === "hello") {
				const agent = this.db.get("SELECT * FROM agents WHERE token=?", String(params.token));
				if (!agent) throw refuse("不认识这个会话");
				agentId = agent.id;
				return this.hello(agent, params, peer);
			}
			if (!agentId || this.links.get(agentId)?.peer !== peer) throw refuse("先 hello");
			try { return await this.fromAgent(this.agent(agentId), method, params); } finally { this.pump(); }
		});
		socket.on("end", () => socket.end());
		socket.on("close", () => {
			if (this.stopped || this.links.get(agentId)?.peer !== peer) return;
			this.links.delete(agentId);
			this.pumpSoon(800);
		});
	}
	hello(agent, { sessionFile, sessionId, pid, idle, waiting = false, delivered = [], missing }, peer) {
		this.links.get(agent.id)?.peer.socket.destroy();
		this.db.tx(() => {
			this.db.update("agents", agent.id, { session_file: sessionFile, session_id: sessionId, started: 1 });
			const seen = new Set(delivered);
			for (const row of this.db.all("SELECT id FROM outbox WHERE agent_id=? AND state='sent'", agent.id)) this.db.update("outbox", row.id, { state: seen.has(row.id) ? "done" : "pending" });
			for (const row of this.db.all("SELECT id FROM outbox WHERE agent_id=? AND state='pending'", agent.id)) if (seen.has(row.id)) this.db.update("outbox", row.id, { state: "done" });
		});
		this.links.set(agent.id, { peer, pid, busy: !idle, waiting, activeAt: Date.now(), idleSince: idle && !waiting ? Date.now() : undefined });
		if (agent.role === "partner") {
			this.collectReports(agent);
			if (missing && idle) this.db.tx(() => this.missing(this.agent(agent.id), "催过一次，伙伴仍没有汇报"));
		}
		peer.afterReply = () => this.pump();
		return { agentId: agent.id, rules: this.rules(), role: agent.role, task: agent.task_id && this.taskIntro(agent) };
	}
	taskIntro(agent) {
		const task = this.task(agent.task_id), readonly = !!task.readonly || !!task.big && agent.phase === this.steps(task.id).length;
		const project = this.project(task.project), cwd = task.readonly ? project.dir : task.worktree;
		// Without a sandbox a read-only partner has no shell; it can still read and search.
		const sandbox = readonly && agent.role === "partner" && this.canSandbox ? sandboxArgs({ ...this.protectedPlaces(), cwd, ...(task.readonly ? {} : { shown: cwd }) }) : null;
		const branch = readonly ? null : { base: project.base, worktree: task.worktree, projects: this.protectedPlaces().readOnly };
		return { id: task.id, title: task.title, readonly, sandbox, branch };
	}
	/** Every registered project with its branches, and the service's own files. */
	protectedPlaces() { return { readOnly: this.db.all("SELECT dir, store FROM projects").flatMap((row) => [row.dir, row.store]), hidden: [this.home] }; }
	async fromAgent(agent, method, params) {
		const link = this.links.get(agent.id);
		link.activeAt = Date.now();
		if (method === "activity") {
			if (params.busy !== undefined) {
				link.busy = params.busy;
				if (!params.busy) link.doing = undefined;
				this.doingChanged();
				// After Escape the user is at the terminal: leave the partner alone for longer.
				link.waiting = params.waiting === true;
				link.idleSince = params.busy || params.aborted || params.waiting ? undefined : Date.now();
			}
			if (params.busy === false) this.db.tx(() => {
				for (const id of params.lost ?? []) this.db.run("UPDATE outbox SET state='pending' WHERE id=? AND agent_id=? AND state='sent'", id, agent.id);
				if (params.lost?.includes(link.wake?.id)) link.wake = undefined;
				this.settled(agent, link, params);
			});
			return;
		}
		if (method === "delivered") {
			const row = this.db.get("SELECT * FROM outbox WHERE id=? AND agent_id=?", params.id, agent.id);
			if (row?.state === "sent") this.db.update("outbox", row.id, { state: "done" });
			return;
		}
		if (method === "doing") {
			const next = String(params.text ?? "").slice(0, 100);
			if (next !== link.doing) { link.doing = next; this.doingChanged(); }
			return;
		}
		if (method === "said") { this.chatChanged(); return; }
		if (method === "spoke") { if (link.wake) link.wake.spoke = true; return; }
		if (method === "memory") return { text: this.memory(agent) };
		if (agent.role === "partner") {
			if (method === "report") return this.collectReports(agent);
			if (method === "missing") return this.db.tx(() => this.missing(agent, "催过一次，伙伴仍没有汇报"));
			if (method === "error") return this.db.tx(() => this.modelError(agent, link, params.message));
			if (method === "confirm") return this.confirm(agent, params);
		} else if (method === "tool") return this.tool(agent, params);
		else if (method === "user" && agent.role === "main") return this.typed(params);
		throw new RpcError(-32601, `没有方法 ${method}`);
	}
	/** A command the user typed into the main conversation. */
	typed({ method, params }) {
		if (method === "pending") {
			const merges = this.db.all("SELECT * FROM tasks WHERE status='awaiting_merge'").map((task) => `等你合入：${say.taskName(task)}。/merge ${task.id}`);
			const choices = this.db.all("SELECT * FROM decisions WHERE status='pending'").map((row) => `等你选：${row.question}\n${json(row.options, []).map((option) => `  /decide ${row.id} ${option.id}  ${option.label}${option.id === row.recommended ? "（建议）" : ""}`).join("\n")}`);
			return { text: [...merges, ...choices].join("\n") || "没有等你处理的事" };
		}
		if (method === "decision.choose") {
			const row = this.db.get("SELECT options FROM decisions WHERE id=?", params.id);
			const option = json(row?.options, []).some((item) => item.id === params.answer);
			return PHONE["decision.answer"].call(this, { id: params.id, ...(option ? { option: params.answer } : { text: params.answer }) });
		}
		if (!["task.merge", "task.sendBack"].includes(method)) throw new RpcError(-32601, `没有方法 ${method}`);
		return PHONE[method].call(this, params);
	}
	/** Runs a bot tool once per key: a repeated request after a lost reply returns the first result. */
	tool(agent, call) {
		if (call.name === "project_add" && agent.role === "main") return this.addByBot(agent, call);
		return this.runTool(agent, call);
	}
	/** The bot puts a directory on the list, or starts a new project, because the user said so in this turn. */
	async addByBot(agent, { args: { dir, name, create = false, aliases = [] }, key }) {
		const known = this.db.get("SELECT result FROM calls WHERE key=?", key);
		if (known) return JSON.parse(known.result);
		const { wake } = this.links.get(agent.id) ?? {};
		need(!wake || wake.spoke, "只有用户说了才能加项目");
		need(dir || create && name, "写清楚目录；新建时至少写名字");
		need(!name || /^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(name), "项目名里不能有斜杠这类符号");
		const place = expand(dir ?? join(usualPlace(this.db.all("SELECT dir FROM projects").map((row) => row.dir)), name));
		need(create || existsSync(place), `没有目录 ${place}。要新建就把 create 设为 true`);
		if (create) await createProject(place);
		const title = name ?? basename(place), same = this.project(title);
		need(!same || same.dir === place, `已经有叫 ${title} 的项目：${same?.dir}。换个名字`);
		const project = await this.addProject({ name: title, dir: place, aliases, check: same?.check_by === "user" ? same.check_cmd : null, setup: same?.setup_cmd });
		const result = { text: `${create ? "已新建" : "已加上"} ${project.name}：${project.dir}，合入 ${project.base}。` };
		this.db.run("INSERT OR IGNORE INTO calls(key, result, at) VALUES(?,?,?)", key, JSON.stringify(result), Date.now());
		return result;
	}
	runTool(agent, { name, args, key }) {
		if (!BOT_TOOLS[agent.role]?.includes(name)) throw refuse(`这个对话不能用 ${name}`);
		return this.db.tx(() => {
			const known = this.db.get("SELECT result FROM calls WHERE key=?", key);
			if (known) return JSON.parse(known.result);
			const result = { text: TOOLS[name].call(this, args, agent) };
			this.db.run("INSERT INTO calls(key, result, at) VALUES(?,?,?)", key, JSON.stringify(result), Date.now());
			return result;
		});
	}
	/** The task a bot tool names, checked against the conversation that calls it. */
	owned(agent, id) {
		const task = this.task(id);
		if (agent.role === "conversation") need(agent.task_id === task.id, `这个对话只管任务 #${agent.task_id}，不能动任务 #${task.id}`);
		return task;
	}
	/** Reads the reports a partner left on disk. They survive a service that was down when the partner finished. */
	collectReports(agent) {
		const dir = this.attemptDir(agent);
		if (!existsSync(dir)) return;
		const found = readdirSync(dir).filter((name) => name.endsWith(".report.json")).map((name) => JSON.parse(readFileSync(join(dir, name), "utf8"))).sort((a, b) => a.reportedAt < b.reportedAt ? -1 : 1);
		this.db.tx(() => { for (const { attemptId, reportedAt, kind, ...payload } of found) if (!this.db.get("SELECT 1 FROM reports WHERE attempt_id=?", attemptId)) this.accept(agent, attemptId, kind, payload); });
	}
	attemptDir(agent) { return join(this.home, "tasks", String(agent.task_id), "attempts", String(agent.id)); }
	accept(agent, attemptId, kind, payload) {
		const task = this.task(agent.task_id);
		const current = LIVE.has(task.status) && this.partner(task)?.id === agent.id;
		const id = this.db.insert("reports", { task_id: task.id, agent_id: agent.id, phase: agent.phase, attempt_id: attemptId, kind, payload, state: !current ? "handled" : kind === "ask" ? "waiting" : "checking", created_at: Date.now() });
		if (!current) return;
		this.db.run("UPDATE reports SET state='handled' WHERE task_id=? AND id<? AND state IN ('waiting','checking')", task.id, id);
		// The user may have answered in the partner's terminal instead of on the card.
		for (const row of this.pending(task, "choice")) this.settleDecision(row, "用户在终端里直接说了");
		if (kind === "ask") {
			this.setTask(task.id, { status: "running", notice: null });
			const ask = this.report(this.db.get("SELECT * FROM reports WHERE id=?", id));
			this.send(this.conversation(task), "wake", say.askWake(task, ask, { decisions: this.decided(task), rules: this.rules() }), { taskId: task.id, reportId: id });
			return;
		}
		for (const item of payload.decisions ?? []) this.decide(task, { question: item.what, reason: item.why, answer: item.what, by_whom: "bot", status: "answered", answered_at: Date.now(), source: { reportId: id } });
		this.setTask(task.id, { status: "reviewing", queued_at: null, notice: null, merge_requested: null });
	}
	missing(agent, why) {
		const task = this.task(agent.task_id);
		if (task.status === "running" && this.partner(task)?.id === agent.id && !this.waitingReport(task)) this.stuck(task, why);
	}
	modelError(agent, link, message) {
		const task = this.task(agent.task_id);
		if (task.status !== "running" || this.partner(task)?.id !== agent.id) return;
		const last = this.db.get("SELECT id FROM outbox WHERE agent_id=? AND kind='partner' ORDER BY id DESC", agent.id);
		this.askAboutError(task, "伙伴", message, last.id, "running");
	}
	askAboutError(task, who, message, outboxId, status) {
		this.setTask(task.id, { status: "awaiting_user", notice: `${who}的模型报错：${message}` });
		this.decide(task, {
			question: `${who}的模型报错，「${task.title}」停在这里。怎么办？`,
			options: [{ id: "retry", label: "再试一次", detail: "额度恢复或换好模型后再点" }, { id: "stop", label: "停下这个任务", detail: "分支保留" }],
			recommended: "retry", reason: String(message).slice(0, 500), source: { type: "error", outboxId, status },
		});
		this.fillSlots();
	}
	/** A bot conversation finished a turn. Its wake must have led to a tool call, otherwise ask again, then ask the user. */
	settled(agent, link, { error }) {
		const wake = link.wake;
		link.wake = undefined;
		if (agent.role === "partner" || !wake?.task_id) return;
		const task = this.task(wake.task_id);
		if (error && LIVE.has(task.status)) return this.askAboutError(task, "bot ", error, wake.id, task.status);
		const report = wake.report_id && this.db.get("SELECT * FROM reports WHERE id=? AND state='waiting'", wake.report_id);
		if (report) this.chase(task, this.report(report));
	}
	/** The bot was told about a report and did nothing with it. */
	chase(task, report) {
		const agent = this.conversation(task), dedupe = `nag-${report.id}`;
		if (!this.db.get("SELECT 1 FROM outbox WHERE dedupe=?", dedupe)) {
			const first = this.db.get("SELECT text FROM outbox WHERE report_id=? ORDER BY id", report.id);
			return this.send(agent, "wake", say.nagWake(task, first.text), { taskId: task.id, reportId: report.id, dedupe });
		}
		this.setTask(task.id, { status: "awaiting_user" });
		if (report.kind === "ask") {
			const options = (report.payload.options ?? []).map((label, index) => ({ id: `option-${index + 1}`, label }));
			this.decide(task, { question: report.payload.question, options, recommended: options.find((option) => option.label === report.payload.recommended)?.id, reason: report.payload.reason });
		} else this.decide(task, { question: `「${task.title}」做完了，bot 没有判断。你来定？`, options: [{ id: "pass", label: "算通过" }, { id: "stop", label: "停下这个任务", detail: "分支保留" }], reason: report.payload.summary, source: { type: "judge" } });
		this.db.update("reports", report.id, { state: "handled" });
		this.fillSlots();
	}
	memory(agent) {
		if (agent.role === "partner") return "";
		const tasks = agent.role === "conversation" ? [this.task(agent.task_id)] : this.db.all("SELECT * FROM tasks ORDER BY id").filter((task) => LIVE.has(task.status));
		return [tasks.length ? "账本里的任务资料：" : "现在没有进行中的任务。", ...tasks.map((task) => say.taskMemory(this.taskView(task)))].join("\n\n");
	}
	/** Holds a push or delete until the user decides. The partner's tool call waits for the result. */
	confirm(agent, { command, cwd, danger: what, key }) {
		const task = this.task(agent.task_id);
		need(LIVE.has(task.status) && this.partner(task)?.id === agent.id, "任务已经结束");
		// After a reconnect the partner repeats the call. The same call never asks, or runs, twice.
		const same = this.db.get("SELECT * FROM decisions WHERE task_id=? AND kind='confirm' AND json_extract(source,'$.key')=?", task.id, key);
		const result = same && JSON.parse(same.source).result;
		if (result) return { text: result };
		const id = same?.id ?? this.db.tx(() => {
			const decision = this.decide(task, {
				kind: "confirm", question: `伙伴要${what}，允许吗？\n${command}`, options: [{ id: "allow", label: "允许这一次" }, { id: "deny", label: "不允许" }],
				reason: `在 ${cwd} 执行。允许后由 bot 服务执行一次。`, source: { command, cwd, key, status: task.status === "awaiting_user" ? "running" : task.status },
			});
			this.setTask(task.id, { status: "awaiting_user" });
			return decision;
		});
		return new Promise((resolve) => { this.holds.set(id, [...this.holds.get(id) ?? [], (message) => resolve({ text: message })]); });
	}

	// ---- side effects ----
	pumpSoon(ms) { setTimeout(() => this.pump(), ms); }
	/** Starts whatever the ledger wants and the outside world does not have yet. Safe to call any time. */
	pump() {
		if (this.stopped) return;
		this.db.tx(() => this.fillSlots());
		for (const agent of this.db.all("SELECT * FROM agents WHERE state='open' OR pane_id IS NOT NULL")) {
			if (agent.state === "open" ? !this.links.has(agent.id) : true) void this.job(`agent-${agent.id}`, () => this.syncAgent(agent.id));
		}
		for (const [id] of this.links) this.deliver(id);
		for (const row of this.db.all("SELECT id FROM reports WHERE state='checking'")) void this.job(`report-${row.id}`, () => this.verify(row.id));
		// One merge at a time per repository, whatever names or worktrees it is registered under. The oldest request goes first.
		for (const row of this.db.all("SELECT tasks.id, projects.store FROM tasks JOIN projects ON projects.name=tasks.project WHERE merge_requested IS NOT NULL AND status='awaiting_merge' ORDER BY merge_requested, tasks.id")) void this.job(`merge-${row.store}`, () => this.merge(row.id));
		for (const row of this.db.all("SELECT id FROM decisions WHERE kind='confirm' AND json_extract(source,'$.execute')='wanted'")) void this.job(`confirm-${row.id}`, () => this.execute(row.id));
	}
	async job(key, work) {
		if (this.jobs.has(key)) return;
		this.jobs.add(key);
		let again = true;
		try { await work(); } catch (error) {
			again = false;
			if (!this.stopped) console.error(`${key}: ${error?.stack ?? error}`);
		} finally { this.jobs.delete(key); }
		if (again && key !== "watch") this.pump();
	}
	deliver(agentId) {
		const link = this.links.get(agentId), agent = this.agent(agentId);
		const rows = this.db.all("SELECT * FROM outbox WHERE agent_id=? AND state IN ('pending','sent') ORDER BY kind IN ('said','user') DESC, id", agentId);
		for (const row of rows) {
			if (row.state === "sent") continue;
			if (row.kind === "wake") {
				// One matter at a time; what the user says goes first.
				if (link.busy || link.wake || rows.some((other) => other.state === "sent" || other.kind === "said" || other.kind === "user")) return;
				link.wake = { ...row };
			}
			if (row.kind === "partner" && this.task(agent.task_id).status !== "running") return;
			this.db.update("outbox", row.id, { state: "sent" });
			if (row.kind !== "note") link.busy = true;
			if (row.kind === "said" && link.wake) link.wake.spoke = true;
			link.activeAt = Date.now();
			link.peer.notify("deliver", { id: row.id, kind: row.kind, text: row.kind === "user" ? json(row.text).full : row.text, taskId: row.task_id });
			if (row.kind === "wake") return;
		}
	}
	/** Brings one agent's pane in line with the ledger: close it, wait for it, or start it with its own session. */
	async syncAgent(id) {
		let agent = this.agent(id);
		if (agent.state === "closed") {
			if (agent.pane_id) await this.herdr.closePane(agent.pane_id);
			for (let i = 0; i < 50 && this.links.has(id); i++) await sleep(100);
			// Still connected, so the process is alive and the number is still its own.
			const { pid } = this.links.get(id) ?? {};
			if (Number.isInteger(pid) && pid > 1) try { process.kill(pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
			this.db.update("agents", id, { pane_id: null, workspace_id: null });
			if (!agent.task_id) return;
			const task = this.task(agent.task_id), repo = this.project(task.project)?.dir;
			// Ignored repositories inside may hold work that exists nowhere else. Git would delete them without a word.
			if (task.status === "merged" && repo && existsSync(task.worktree) && !nestedRepositories(task.worktree).length) await removeWorktree(repo, task.worktree);
			this.event("task", { taskId: agent.task_id });
			return;
		}
		if (agent.pane_id) {
			for (let i = 0; i < 40; i++) {
				if (this.links.has(id) || this.stopped) return;
				const snapshot = await this.herdr.snapshot();
				if (!snapshot.panes.some((pane) => pane.pane_id === agent.pane_id)) break;
				if (!snapshot.agents.some((item) => item.pane_id === agent.pane_id) && i >= 4) break;
				await sleep(500);
			}
			if (this.links.has(id) || this.stopped) return;
			await this.herdr.closePane(agent.pane_id);
			this.db.update("agents", id, { pane_id: null, workspace_id: null });
		}
		agent = this.agent(id);
		if (agent.state !== "open") return;
		const recent = (this.repairs.get(id) ?? []).filter((at) => at > Date.now() - 5 * MINUTE);
		if (recent.length >= 4) {
			if (agent.role === "partner" && this.task(agent.task_id).status === "running") {
				this.db.tx(() => { this.closeAgent(agent); this.stuck(this.task(agent.task_id), "伙伴的终端反复退出"); });
				return;
			}
			return void await sleep(30_000);
		}
		this.repairs.set(id, [...recent, Date.now()]);
		try { await this.openAgent(agent); } catch (error) {
			if (!(error instanceof BranchGone)) throw error;
			const task = this.task(agent.task_id);
			this.db.tx(() => {
				this.closeAgent(agent);
				if (task.status === "running") this.stuck(task, error.message);
				else this.setTask(task.id, { notice: error.message });
			});
		}
	}
	async openAgent(agent) {
		const task = agent.task_id ? this.task(agent.task_id) : undefined;
		const project = task && this.project(task.project);
		const args = [], env = { PI_BOT_TOKEN: agent.token, PI_BOT_AGENT_SOCK: join(this.home, "agents.sock"), PI_BOT_ROLE: agent.role };
		const resuming = agent.started && agent.session_file && existsSync(agent.session_file);
		let cwd, label, workspaceId;
		if (agent.role === "partner") {
			cwd = task.readonly ? project.dir : await this.worktree(task, project);
			if (task.readonly) workspaceId = await this.liveWorkspace(project.workspace_id);
			label = `#${task.id} ${task.title}`.slice(0, 40);
			Object.assign(env, NO_PUSH_ENV, { PI_BOT_ATTEMPTS: this.attemptDir(agent) });
			mkdirSync(env.PI_BOT_ATTEMPTS, { recursive: true, mode: 0o700 });
			args.push("--approve", "-e", join(PACKAGE, "extensions", "task.ts"));
			if (task.model && !resuming) args.push("--model", task.model);
		} else {
			cwd = agent.role === "main" ? join(this.home, "home") : project.dir;
			label = agent.role === "main" ? "Bot" : `#${task.id} 任务对话`;
			workspaceId = agent.role === "main" ? undefined : await this.liveWorkspace(this.mainAgent().workspace_id);
			args.push("--approve", "-e", join(PACKAGE, "extensions", "bot.ts"), "--tools", ["read", "grep", "find", "ls", ...BOT_TOOLS[agent.role]].join(","));
			if (agent.role === "conversation") args.push("--append-system-prompt", join(this.home, "home", "AGENTS.md"));
			else if (!resuming) args.push("--model", this.config.bot.model, "--thinking", this.config.bot.thinking);
		}
		if (agent.role === "conversation" && !resuming) {
			// Prefer a quiet moment, but do not wait for a user who keeps talking.
			const main = this.mainAgent();
			for (let i = 0; i < 20 && this.links.get(main.id)?.busy; i++) await sleep(250);
			args.push("--fork", this.mainAgent().session_file);
		}
		args.push("--session-id", agent.session_id, "--name", label);
		const pane = await this.herdr.createPane({ workspaceId, cwd, label, env });
		this.db.update("agents", agent.id, { pane_id: pane.paneId, workspace_id: pane.workspaceId });
		if (task?.readonly && agent.role === "partner" && !workspaceId) this.db.run("UPDATE projects SET workspace_id=? WHERE name=?", pane.workspaceId, project.name);
		const started = this.herdr.startPi(`${agent.role}-${agent.id}-${Date.now().toString(36)}`, pane.paneId, args);
		// Herdr returns once Pi is idle, but a partner is at work as soon as it connects. Only the main conversation has to be idle.
		if (agent.role === "main") await started;
		else {
			let failure;
			started.catch((error) => { failure = error; });
			for (let i = 0; i < 700 && !this.links.has(agent.id) && !this.stopped; i++) { if (failure) throw failure; await sleep(100); }
		}
		for (let i = 0; i < 100 && !this.links.has(agent.id); i++) await sleep(100);
		if (!this.links.has(agent.id)) throw new Error(`${label} 的 pi 启动后没有连上 bot 服务`);
		if (resuming && task && agent.role === "partner" && this.interrupted(agent, task)) this.db.tx(() => this.send(agent, "partner", say.resumeText(task), { taskId: task.id }));
		if (task) this.event("task", { taskId: task.id });
	}
	/** True when a restarted partner sits idle in the middle of its work and nothing else is on its way to it. */
	interrupted(agent, task) {
		return this.task(task.id).status === "running" && !this.links.get(agent.id).busy && !this.links.get(agent.id).waiting && !this.waitingReport(task)
			&& !this.db.get("SELECT 1 FROM outbox WHERE agent_id=? AND state IN ('pending','sent')", agent.id);
	}
	async liveWorkspace(id) { return id && (await this.herdr.snapshot()).workspaces.some((workspace) => workspace.workspace_id === id) ? id : undefined; }
	async worktree(task, project) {
		if (task.worktree && existsSync(join(task.worktree, ".git"))) return task.worktree;
		const path = task.worktree ?? join(this.home, "worktrees", `${task.id}-${project.name.replace(/[^\w.-]+/g, "-")}`);
		// Only a task that never started gets a new branch. A lost one is not replaced: an empty branch would look like finished work.
		if (task.base_commit && !(await branchExists(project.dir, task.branch))) throw new BranchGone(task.branch);
		const base = task.base_commit ?? await head(project.dir, project.base);
		mkdirSync(join(this.home, "worktrees"), { recursive: true, mode: 0o700 });
		await addWorktree(project.dir, path, task.branch, base);
		this.setTask(task.id, { worktree: path, base_commit: base });
		if (task.big) this.db.run("UPDATE steps SET base_commit=? WHERE task_id=? AND idx=0 AND base_commit IS NULL", base, task.id);
		return path;
	}
	/**
	 * What a project still lacks for checking work by itself. One task at a time adds it, and only once: what the user
	 * did not want in is not brought up again.
	 */
	prepare(task, project) {
		if (task.readonly || project.prepared) return;
		if (this.db.all("SELECT status FROM tasks WHERE project=? AND setup=1 AND id<>?", project.name, task.id).some((other) => LIVE.has(other.status))) return;
		const check = !project.check_cmd, skill = !!project.own && ![".agents", ".claude", ".pi"].some((dir) => existsSync(join(project.dir, dir, "skills", "verify", "SKILL.md")));
		if (!check && !skill) return;
		this.db.update("tasks", task.id, { setup: 1 });
		return { check, skill, own: !!project.own, guide: join(PACKAGE, "prompts", "verify.md") };
	}
	/** Checks a report against the worktree before the bot sees it. */
	async verify(id) {
		const report = this.report(this.db.get("SELECT * FROM reports WHERE id=?", id));
		const task = this.task(report.task_id), project = this.project(task.project), steps = this.steps(task.id);
		const final = !!task.big && task.phase === steps.length;
		const evidence = {}, notes = [];
		let problem;
		if (report.payload.status === "done" && !task.readonly && !final) problem = await this.inspect(task, project, report, evidence, notes);
		if (this.stopped) return;
		const diff = task.worktree ? await numstat(task.worktree, task.base_commit, "HEAD") : undefined;
		const at = task.worktree && await head(task.worktree);
		this.db.tx(() => {
			if (this.db.get("SELECT state FROM reports WHERE id=?", id).state !== "checking") return;
			if (diff) this.db.update("tasks", task.id, { diff });
			this.db.update("reports", id, { evidence });
			if (problem) return this.autoReturn(this.task(task.id), ...problem);
			this.db.update("reports", id, { state: "waiting" });
			this.db.update("tasks", task.id, { auto_returns: 0 });
			if (task.big && !final && at) this.db.run("UPDATE steps SET base_commit=? WHERE task_id=? AND idx=?", at, task.id, task.phase + 1);
			this.event("task", { taskId: task.id });
			const stage = final ? "全部步骤做完后的总审。" : task.big ? `第 ${task.phase + 1} 步，共 ${steps.length} 步：${steps[task.phase].text}` : undefined;
			this.send(this.conversation(task), "wake", say.reportWake(task, { ...report, id }, { decisions: this.decided(task), rules: this.rules(), evidence: notes.length ? `bot 服务核对：${notes.join("；")}` : undefined, stage }), { taskId: task.id, reportId: id });
		});
	}
	async inspect(task, project, report, evidence, notes) {
		const from = task.big ? this.steps(task.id)[task.phase].base_commit ?? task.base_commit : task.base_commit;
		const dirty = await trackedChanges(task.worktree);
		if (dirty) return ["没有提交，工作区还有改动。", dirty.slice(0, 1000)];
		const nested = await nestedWork(task.worktree, task.created_at);
		const loose = nested.filter((repo) => repo.dirty);
		if (loose.length) return [`里面的仓库还有没提交的改动：${loose.map((repo) => repo.path).join("、")}`];
		if (nested.length) {
			evidence.repos = nested;
			notes.push(`改动在里面的仓库：${nested.map((repo) => `${repo.path}（${repo.branch || "没有分支"}，${repo.commits} 个提交，${repo.pushed ? "已推送" : "没有推送"}）`).join("；")}。服务没有替这些仓库跑检查，看伙伴写的验证够不够`);
		}
		const only = nested.length > 0 && await head(task.worktree) === from;
		if (!nested.length && await head(task.worktree) === from) return ["没有提交。这个分支上还没有新的提交。"];
		const branch = await git(task.worktree, "branch", "--show-current");
		if (branch !== task.branch) return [`没有提交到任务分支。现在在 ${branch || "游离的提交"} 上，应该在 ${task.branch} 上。`];
		const failed = !only && await this.runCheck(task, project, report, evidence, notes);
		if (failed) return failed;
		if (!task.big) {
			const commits = (await git(task.worktree, "log", "--format=%ct", `${from}..HEAD`)).split("\n").map((value) => Number(value) * 1000);
			const review = findReview(task.worktree, Math.max(task.round_at, commits.at(-1)));
			if (!review) return ["没有审查。用 herdr_subagents 叫 reviewer 帮手审一遍，审完再汇报。"];
			evidence.review = review;
			notes.push(`审查跑过了${review.summary ? `（${review.summary}）` : ""}`);
		}
		const extra = await untracked(task.worktree);
		if (extra.length) notes.push(`有 ${extra.length} 个没加进 Git 的文件：${extra.slice(0, 5).join("、")}`);
	}
	/** Runs the project's check, or tries the one this report brings. Returns why the report goes back. */
	async runCheck(task, project, report, evidence, notes) {
		const log = `check-${report.id}.log`, offered = report.payload.check?.command?.trim();
		const why = (command, result) => [`检查没过：${command}${result.timedOut ? " 超时" : ` 退出码 ${result.code}`}`, `${result.stdout}\n${result.stderr}`.trim().slice(-3000)];
		if (offered && offered !== (task.check_cmd ?? project.check_cmd)) {
			if (project.check_by === "user") return ["检查命令是用户定的，不能换。觉得它不对，就用 task_ask 说明。"];
			const problem = noRealCheck(offered);
			if (problem) return [`${problem}：${offered}`];
			// It has to work without anything that only exists in the partner's directory.
			const path = join(this.home, "merging", `check-${task.id}`);
			const result = await withCheckout(project.dir, path, await head(task.worktree), () => this.inProject(offered, task, path, log));
			if (result.code !== 0) { const [reason, output] = why(offered, result); return [`${reason}\n你交的检查命令要能在只有已提交内容的干净目录里跑通，依赖也由它装。`, output]; }
			if (this.stopped) return;
			this.db.update("tasks", task.id, { check_cmd: offered });
			evidence.check = { ok: true, command: offered, added: true, ...(project.check_cmd ? { replaces: project.check_cmd } : {}) };
			notes.push(`伙伴${project.check_cmd ? `把检查命令从 ${project.check_cmd} 换成了` : "给项目加了检查命令"} ${offered}（${report.payload.check.why}），在干净目录里跑通了。看它是不是真的能查出错，没有变松`);
			return;
		}
		const command = task.check_cmd ?? project.check_cmd;
		if (!command) return void notes.push("这个项目还没有检查命令，没有重跑检查");
		// Another task brought the check to main after this one started. Its files may be missing here; the merge brings both together.
		if (!task.check_cmd && project.check_since && !(await isAncestor(project.dir, project.check_since, task.branch))) {
			evidence.check = { later: true, command };
			return void notes.push(`检查命令（${command}）是这个任务开始后才有的，合入前会跑`);
		}
		const result = await this.inProject(command, task, task.worktree, log);
		evidence.check = { ok: result.code === 0, command, ...(task.check_cmd ? { added: true } : {}) };
		if (result.code !== 0) return why(command, result);
		notes.push(`检查通过（${command}）`);
	}
	/** Runs one of the project's own commands, which cannot push. */
	inProject(command, task, cwd, log) {
		return run("bash", ["-c", command], { cwd, env: this.cleanEnv(NO_PUSH_ENV), timeoutMs: CHECK_TIMEOUT, log: join(this.home, "tasks", String(task.id), log) });
	}
	cleanEnv(extra = {}) { return { ...this.herdr.env, GIT_TERMINAL_PROMPT: "0", ...extra }; }
	/**
	 * Merges one task. The latest main and the task's commits meet in a throwaway checkout, the check runs there, and main
	 * moves to exactly that commit. Nobody works in that directory, so what happens in the task's own one does not matter.
	 * The user can stop or return the task at any time: after every wait the request is checked again, and a request that is
	 * gone changes nothing any more.
	 */
	async merge(id) {
		const project = this.project(this.task(id).project), request = this.task(id).merge_requested;
		const wanted = () => {
			if (this.stopped) return false;
			const task = this.task(id);
			return !!request && task.merge_requested === request && task.status === "awaiting_merge";
		};
		const refuseMerge = (notice) => { if (wanted()) this.setTask(id, { merge_requested: null, notice }); };
		const back = (reason, detail) => this.db.tx(() => { if (wanted()) this.sendBack(this.task(id), `${reason}\n${detail}`); });
		// Why main cannot move now, because of what the user is doing with it.
		const inUse = async (checkout) => {
			if (rebasing(project.store, project.base)) return `你正在 rebase ${project.base}，没有合入。做完再点合入。`;
			const files = checkout && await uncommitted(checkout);
			return files && `${checkout} 里有没提交的改动，没有合入。先提交或收起这些改动，再点合入。\n${files.split("\n").slice(0, 5).join("\n")}`;
		};
		try {
			for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt++) {
				const task = this.task(id), tip = await branchHead(project.dir, task.branch);
				if (!tip) return refuseMerge(`${new BranchGone(task.branch).message}没有合入。`);
				if (await isAncestor(project.dir, tip, project.base)) {
					// Either the service died right after main moved, or there is nothing to merge. Only the ledger can tell.
					const last = json(task.merging, {});
					if (last.tip === tip && await isAncestor(project.dir, last.checked, project.base)) return this.merged(id, project, tip);
					return refuseMerge(`任务分支 ${task.branch} 上没有 ${project.base} 还没有的提交，没有可以合入的内容。`);
				}
				const before = await inUse(await checkoutOf(project.dir, project.base));
				if (before) return refuseMerge(before);
				if (!wanted()) return;
				const path = join(this.home, "merging", String(id));
				const { checked, end } = await withCheckout(project.dir, path, tip, () => this.checkMerge(project, task, path, wanted));
				if (!wanted()) return;
				if (end) return end.notice ? refuseMerge(end.notice) : back(end.back, end.detail);
				// The check can take minutes. Ask again right before main moves.
				let problem;
				const outcome = await fastForward(project.dir, project.base, checked, async (checkout) => {
					problem = await inUse(checkout) || await branchHead(project.dir, task.branch) !== tip && `检查的时候，任务分支 ${task.branch} 变了，没有合入。确认后再点合入。`;
					if (problem || !wanted()) return false;
					this.db.update("tasks", id, { merging: { tip, checked } });
					return true;
				});
				if (problem) return refuseMerge(problem);
				if (outcome === "merged") return this.merged(id, project, tip);
				if (!wanted()) return;
			}
			refuseMerge(`检查的时候 ${project.base} 一直有新的提交，试了 ${MERGE_ATTEMPTS} 次都没有合入。稍后再点合入。`);
		} catch (error) {
			if (this.stopped) return;
			console.error(`merge-${id}: ${error?.stack ?? error}`);
			refuseMerge(`没有合入：${String(error.message).slice(0, 300)}`);
		}
	}
	/** Works in the throwaway checkout. Returns the commit that passed, or how the merge ends. */
	async checkMerge(project, task, path, wanted) {
		const files = await mergeBase(path, project.base, `Merge ${project.base} into ${task.branch}`);
		if (files) return { end: { back: `和最新的 ${project.base} 有冲突。先把 ${project.base} 并进当前分支，解决后提交。`, detail: `冲突的文件：${files.join("、")}` } };
		const checked = await head(path);
		const output = (result) => `${result.timedOut ? "超时" : `退出码 ${result.code}`}\n${`${result.stdout}\n${result.stderr}`.trim().slice(-3000)}`;
		const command = task.check_cmd ?? project.check_cmd;
		if (command && project.setup_cmd && wanted()) {
			const setup = await this.inProject(project.setup_cmd, task, path, "setup-merge.log");
			// Usually the network or the command itself, which the partner cannot repair.
			if (setup.code !== 0) return { end: { notice: `准备命令没成功，没有合入：${project.setup_cmd} ${output(setup)}`.slice(0, 600) } };
		}
		if (!command || !wanted()) return { checked };
		const result = await this.inProject(command, task, path, "check-merge.log");
		if (result.code === 0) return { checked };
		const hint = `这次检查在一个干净的目录里跑，里面只有已提交的内容，并入了最新的 ${project.base}${project.setup_cmd ? `，先跑过准备命令 ${project.setup_cmd}` : ""}。先看是不是漏提交了文件。${project.check_by === "user" ? "如果是缺依赖或本机配置，不要改代码绕过，用 task_ask 说明需要用户设置什么准备命令。" : "如果是命令本身的问题，例如没装依赖，就修好它，把新命令写进汇报的 check。"}`;
		return { end: { back: `检查没过。${hint}`, detail: `${command} ${output(result)}` } };
	}
	/** Git has the merge now, so the ledger says so, even if the user stopped the task in that very moment. */
	async merged(id, project, tip) {
		const { worktree } = this.task(id), inside = this.innerWork(this.task(id));
		// Uncommitted work is not part of the merge. Say so; the directory stays because Git does not remove it.
		const left = existsSync(join(worktree, ".git")) ? await uncommitted(worktree).catch(() => "") : "";
		if (this.stopped) return;
		this.db.tx(() => {
			this.setTask(id, { status: "merged", merge_requested: null, merged_commit: tip, notice: left ? `已合入。任务目录里还有没提交的内容，没有合入，保留在 ${worktree}\n${left.split("\n").slice(0, 5).join("\n")}` : inside });
			// From here on every task of this project is checked with what this one brought, unless the user chose otherwise.
			const { check_cmd: command, setup, merging } = this.task(id);
			if (command) this.db.run("UPDATE projects SET check_cmd=?, check_by='bot', check_since=? WHERE name=? AND check_by IS NOT 'user'", command, json(merging, {}).checked ?? tip, project.name);
			if (setup) this.db.run("UPDATE projects SET prepared=1 WHERE name=?", project.name);
			this.finish(this.task(id), `已合入 ${project.base}`);
		});
	}
	/** Runs a confirmed command once. It is marked first: after a crash it is reported, never repeated. */
	async execute(id) {
		const row = this.db.get("SELECT * FROM decisions WHERE id=?", id), source = JSON.parse(row.source);
		if (!LIVE.has(this.task(row.task_id).status)) return void this.db.tx(() => this.confirmDone(this.task(row.task_id), row, { ...source, execute: "denied" }, `任务已停下，没有执行：${source.command}`));
		this.db.update("decisions", id, { source: { ...source, execute: "started" } });
		const result = await run("bash", ["-c", source.command], { cwd: source.cwd, env: this.cleanEnv(), timeoutMs: COMMAND_TIMEOUT });
		if (this.stopped) return;
		const output = `${result.stdout}\n${result.stderr}`.trim().slice(-3000);
		this.db.tx(() => {
			this.db.update("decisions", id, { source: { ...source, execute: "done", code: result.code } });
			this.confirmDone(this.task(row.task_id), row, source, `用户允许了，bot 服务已执行一次，不要再执行：${source.command}\n退出码 ${result.code}${output ? `\n${output}` : ""}`);
		});
	}
	async watchPartners() {
		// A report whose wake was lost, for example because the bot's terminal closed in the middle of it.
		for (const row of this.db.all("SELECT * FROM reports WHERE state='waiting' AND NOT EXISTS(SELECT 1 FROM outbox WHERE report_id=reports.id AND state IN ('pending','sent'))")) {
			const task = this.task(row.task_id), link = this.links.get(this.conversation(task).id);
			if (link && !link.busy && !link.wake) this.db.tx(() => this.chase(task, this.report(row)));
		}
		const waiting = this.db.all("SELECT * FROM tasks WHERE status='running'").map((task) => ({ task, agent: this.partner(task) })).filter(({ agent }) => this.links.has(agent.id));
		if (!waiting.length) return this.pump();
		const { agents } = await this.herdr.snapshot();
		for (const { task, agent } of waiting) {
			const link = this.links.get(agent.id), now = Date.now();
			if (!link || this.waitingReport(task) || this.task(task.id).status !== "running") continue;
			const blocked = agents.find((item) => item.pane_id === agent.pane_id)?.agent_status === "blocked";
			link.blockedSince = blocked ? link.blockedSince ?? now : undefined;
			const why = link.blockedSince && now - link.blockedSince > IDLE_LIMIT ? "伙伴的终端在等人操作"
				: link.idleSince && now - Math.max(link.idleSince, link.activeAt) > IDLE_LIMIT ? "伙伴停下了，没有汇报"
					: now - link.activeAt > SILENT_LIMIT ? `伙伴 ${SILENT_LIMIT / MINUTE} 分钟没有动静` : undefined;
			if (why) this.db.tx(() => this.stuck(this.task(task.id), why));
		}
		this.pump();
	}

	// ---- schedules ----
	now() {
		const file = process.env.PI_BOT_CLOCK_FILE;
		return file ? Number(readFileSync(file, "utf8")) || this.lastNow || Date.now() : Date.now();
	}
	tick() {
		const now = this.lastNow = this.now();
		for (const row of this.db.all("SELECT id FROM schedules WHERE enabled=1 AND next_run_at<=?", now)) void this.job(`schedule-${row.id}`, () => this.runSchedule(row.id, now));
	}
	async runSchedule(id, now) {
		const schedule = this.db.get("SELECT * FROM schedules WHERE id=?", id);
		if (!schedule?.enabled || schedule.next_run_at > now) return;
		// Moving the time first makes a missed schedule run once, however many times were missed.
		this.db.update("schedules", id, { next_run_at: nextRun(schedule.when_text, now) });
		const cwd = schedule.project ? this.project(schedule.project)?.dir : join(this.home, "home");
		if (!cwd) return void this.db.tx(() => {
			this.db.update("schedules", id, { enabled: false, last: { at: now, time: clockText(now), summary: `项目 ${schedule.project} 已经移除，定时自动关闭`, wokeBot: false, failed: true } });
			this.event("schedule", { scheduleId: id });
		});
		const result = this.canSandbox ? await runCheckScript(schedule.script, { ...this.protectedPlaces(), cwd, env: this.cleanEnv(NO_PUSH_ENV), timeoutMs: COMMAND_TIMEOUT }) : { code: 1, stdout: "", stderr: NEEDS_SANDBOX };
		if (this.stopped) return;
		const output = result.stdout.trim().slice(-6000), before = json(schedule.last, null);
		const ended = result.code === 10, failed = !ended && result.code !== 0;
		const wokeBot = failed ? !before?.failed : !ended && !!output;
		const summary = ended ? "条件已满足，以后不用再跑" : failed ? `脚本失败，退出码 ${result.code}` : output ? "有变化，已交给 bot" : "没有变化，没有调用模型";
		this.db.tx(() => {
			this.db.update("schedules", id, { last: { at: now, time: clockText(now), summary, wokeBot, failed }, ...(ended ? { enabled: false } : {}) });
			if (wokeBot) this.send(this.mainAgent(), "wake", say.scheduleWake(schedule, failed ? `${output}\n${result.stderr.trim().slice(-2000)}`.trim() : output, failed));
			this.event("schedule", { scheduleId: id });
		});
	}
	scheduleView(row) { return { id: row.id, title: row.title, when: row.when_text, enabled: !!row.enabled, nextRunAt: row.next_run_at, nextTime: clockText(row.next_run_at), last: json(row.last, null), project: row.project, prompt: row.prompt }; }
}

const clockText = (at) => { const date = new Date(at); return `${date.getMonth() + 1}月${date.getDate()}日 ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`; };
const projectView = (row) => ({ name: row.name, dir: row.dir, aliases: JSON.parse(row.aliases), check: row.check_cmd, setup: row.setup_cmd, checkBy: row.check_by, own: !!row.own, base: row.base });
const eventView = (row) => ({ ...json(row.data, {}), seq: row.seq, type: row.type, at: row.at, ...(row.task_id ? { taskId: row.task_id } : {}), ...(row.decision_id ? { decisionId: row.decision_id } : {}) });

// `this` is the service.
const PHONE = {
	"bot.main"() { const main = this.mainAgent(), ready = this.mainReady(); return { sessionFile: ready ? main.session_file : null, paneId: ready ? main.pane_id : null, herdrSession: this.herdr.session }; },
	/** Everything the phone's lists need in one round trip. */
	"bot.overview"() {
		const main = this.mainAgent();
		const last = main.session_file ? this.transcript(main.session_file).refresh().at(-1) : undefined;
		return {
			tasks: this.db.all(`SELECT * FROM tasks WHERE status IN (${[...LIVE].map((name) => `'${name}'`)}) OR id IN (SELECT id FROM tasks ORDER BY id DESC LIMIT 100) ORDER BY id DESC`).map((row) => this.taskView(row)),
			decisions: this.db.all("SELECT * FROM decisions WHERE status='pending' ORDER BY id").map((row) => this.decisionView(row)),
			schedules: this.db.all("SELECT * FROM schedules ORDER BY id").map((row) => this.scheduleView(row)),
			version: VERSION, projects: this.db.get("SELECT COUNT(*) AS n FROM projects").n, ready: this.mainReady(), busy: !!this.links.get(main.id)?.busy, last: last ?? null, herdrSession: this.herdr.session, seq: this.lastSeq(), chat: this.chatRevision,
		};
	},
	"chat.list"(params) { return this.chat(params); },
	/** Says something to the main conversation. The same key is sent once, however often the phone retries. */
	"chat.send"({ text: words, key }) {
		const dedupe = `said-${text(key, "key")}`;
		if (!this.db.get("SELECT 1 FROM outbox WHERE dedupe=?", dedupe)) { this.send(this.mainAgent(), "said", text(words, "text"), { dedupe }); this.chatChanged(); }
		return { ok: true };
	},
	async "project.add"(params) { return { project: await this.addProject(params) }; },
	"project.list"() { return { projects: this.db.all("SELECT * FROM projects ORDER BY name").map(projectView) }; },
	"project.remove"({ name }) {
		need(this.project(name), `没有项目 ${name}`);
		need(!this.db.all("SELECT status FROM tasks WHERE project=?", name).some((task) => LIVE.has(task.status)), "这个项目还有没结束的任务");
		this.db.run("DELETE FROM projects WHERE name=?", name);
		return { ok: true };
	},
	"task.list"() { return { tasks: this.db.all("SELECT * FROM tasks ORDER BY id").map((row) => this.taskView(row)) }; },
	async "task.get"({ id }) {
		const task = this.task(id);
		if (LIVE.has(task.status) && task.worktree && existsSync(task.worktree)) this.db.update("tasks", task.id, { diff: await numstat(task.worktree, task.base_commit, "HEAD") });
		return { task: this.taskView(this.task(id)) };
	},
	"task.message"({ id, text: words, key }) {
		const task = this.task(id), dedupe = key ? `user-${key}` : null;
		need(LIVE.has(task.status), `任务 #${id} 已经结束`);
		if (dedupe && this.db.get("SELECT 1 FROM outbox WHERE dedupe=?", dedupe)) return { ok: true };
		this.send(this.conversation(task), "user", JSON.stringify({ words: text(words, "text"), full: say.userWords(task, words.trim()) }), { taskId: task.id, dedupe });
		this.event("task", { taskId: task.id });
		return { ok: true };
	},
	"task.merge"({ id, report }) { this.sameReport(id, report); return { task: this.taskView(this.requestMerge(id)) }; },
	"task.sendBack"({ id, reason, report }) {
		this.sameReport(id, report);
		const task = this.task(id);
		need(["awaiting_merge", "unconfirmed"].includes(task.status), `任务 #${id} 现在是“${say.statusName(task.status)}”，不能退回`);
		this.db.tx(() => this.sendBack(task, text(reason, "reason")));
		return { task: this.taskView(this.task(id)) };
	},
	"task.stop"({ id, all }) {
		const tasks = all ? this.db.all("SELECT * FROM tasks") : [this.task(id)];
		this.db.tx(() => { for (const task of tasks) this.stopTask(task); });
		return { ok: true };
	},
	/** Reopens the partner's terminal with its own session, so the user can take over. */
	async "task.open"({ id }) {
		let opened = false;
		for (let i = 0; i < 250; i++) {
			opened ||= this.db.tx(() => this.openTerminal(id));
			this.pump();
			if (opened && this.links.has(this.partner(this.task(id)).id)) break;
			await sleep(100);
		}
		need(this.links.has(this.partner(this.task(id)).id), "终端没有打开，请再试一次");
		return { task: this.taskView(this.task(id)) };
	},
	async "task.diff"({ id }) {
		const task = this.task(id);
		if (!task.base_commit) return { diff: "" };
		const parts = [];
		for (const repo of this.lastReport(task)?.evidence.repos ?? []) if (repo.from) parts.push(await git(join(task.worktree, repo.path), "diff", "--no-color", "--no-ext-diff", `--src-prefix=a/${repo.path}/`, `--dst-prefix=b/${repo.path}/`, repo.from, repo.to).catch(() => ""));
		parts.unshift(await git(need(this.project(task.project), `项目 ${task.project} 已经移除，看不了改动`).dir, "diff", "--no-color", "--no-ext-diff", `${task.base_commit}...${task.merged_commit ?? task.branch}`));
		const diff = parts.filter(Boolean).join("\n");
		const limit = 1024 * 1024;
		return { diff: diff.length > limit ? diff.slice(0, limit) : `${diff}\n`, truncated: diff.length > limit };
	},
	"decision.list"({ status }) { return { decisions: this.db.all("SELECT * FROM decisions WHERE ? IS NULL OR status=? ORDER BY id", status ?? null, status ?? null).map((row) => this.decisionView(row)) }; },
	"decision.answer"(params) { return { decision: this.decisionView(this.db.tx(() => this.answer(params))) }; },
	"decision.overturn"(params) { return { decision: this.decisionView(this.db.tx(() => this.overturn(params))) }; },
	"rule.list"() { return { rules: this.rules() }; },
	"rule.remove"({ id }) { this.db.run("DELETE FROM rules WHERE id=?", Number(id)); this.pushRules(); return { ok: true }; },
	"schedule.list"() { return { schedules: this.db.all("SELECT * FROM schedules ORDER BY id").map((row) => this.scheduleView(row)) }; },
	"schedule.toggle"({ id, enabled }) {
		const row = need(this.db.get("SELECT * FROM schedules WHERE id=?", Number(id)), `没有定时 ${id}`);
		if (typeof enabled !== "boolean") throw new RpcError(-32602, "enabled 要是 true 或 false");
		if (enabled !== !!row.enabled) this.db.update("schedules", row.id, { enabled, ...(enabled ? { next_run_at: nextRun(row.when_text, this.now()) } : {}) });
		this.event("schedule", { scheduleId: row.id });
		return { schedule: this.scheduleView(this.db.get("SELECT * FROM schedules WHERE id=?", row.id)) };
	},
	/** Answers as soon as anything changed since the given marks, or after `ms`. For clients that make one call at a time. */
	"events.wait"({ since = 0, chat = 0, ms = 20_000 }, peer) {
		const changed = () => this.lastSeq() !== since || this.chatRevision !== chat;
		const marks = () => ({ seq: this.lastSeq(), chat: this.chatRevision });
		if (changed()) return marks();
		return new Promise((resolve) => {
			const done = () => { clearTimeout(timer); this.waiters.delete(wake); peer.socket.off("close", done); if (!this.stopped) resolve(marks()); };
			const wake = () => { if (changed()) done(); };
			const timer = setTimeout(done, Math.min(ms, 25_000));
			this.waiters.add(wake);
			peer.socket.on("close", done);
		});
	},
	"events.watch"({ since }, peer) {
		const cursor = this.lastSeq();
		peer.seq = since ?? cursor;
		peer.watching = true;
		// Events go out after this reply, so the client knows the cursor first.
		peer.afterReply = () => { this.watchers.add(peer); this.sendEvents(peer); };
		return { cursor };
	},
};

// What the bot's model can do. There is no tool that merges, pushes or answers for the user.
const TOOLS = {
	project_list() {
		const rows = this.db.all("SELECT * FROM projects ORDER BY name").map(projectView);
		return [
			rows.length ? rows.map((row) => `- ${row.name}${row.aliases.length ? `（也叫 ${row.aliases.join("、")}）` : ""}：${row.dir}${row.check ? `，检查命令 ${row.check}` : ""}`).join("\n") : "还没有项目。请用户说要管哪些目录，再用 project_add 加进来。",
			`新项目默认建在 ${usualPlace(rows.map((row) => row.dir))}。`,
		].join("\n");
	},
	task_list(_args, agent) { return this.memory(agent); },
	task_dispatch({ project: name, title, goal, steps = [], readonly = false, model }, agent) {
		// A report must never start new work by itself, or one task could breed others without end.
		const { wake } = this.links.get(agent.id) ?? {};
		need(!wake?.task_id || wake.spoke, `现在在处理任务 #${wake?.task_id}，不能派新任务。只有用户说了，或定时有变化时才能派`);
		const project = need(this.project(name) ?? this.db.all("SELECT * FROM projects").find((row) => JSON.parse(row.aliases).includes(name)), `没有项目“${name}”。先用 project_list 看有哪些项目`);
		if (model && !/^[^/\s]+\/\S+$/.test(model)) throw refuse("model 要写成 provider/id");
		const now = Date.now(), big = steps.length > 0;
		const id = this.db.insert("tasks", { title: text(title, "title"), goal: text(goal, "goal"), status: "queued", project: project.name, readonly, big, model, round_at: now, queued_at: now, created_at: now, updated_at: now });
		const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
		if (!readonly) this.db.update("tasks", id, { branch: `bot/${id}${slug ? `-${slug}` : ""}` });
		mkdirSync(join(this.home, "tasks", String(id)), { recursive: true, mode: 0o700 });
		steps.forEach((step, idx) => this.db.insert("steps", { task_id: id, idx, text: text(step, "steps") }));
		const task = this.task(id);
		if (big) {
			this.newAgent({ role: "conversation", taskId: id, state: "open" });
			this.startStep(task, 0);
		} else {
			this.newAgent({ role: "partner", taskId: id, phase: 0 });
			this.activate(task, { text: say.dispatchText(task, project, { prepare: this.prepare(task, project) }) });
		}
		return `已派出任务 #${id}「${task.title}」，项目 ${project.name}。${this.task(id).status === "queued" ? "现在满员，正在排队。" : ""}有结果会叫醒你，不用等。`;
	},
	task_reply({ task: id, text: words }, agent) {
		const task = this.owned(agent, id);
		need(LIVE.has(task.status), `任务 #${id} 已经${say.statusName(task.status)}`);
		text(words, "text");
		if (agent.role === "main" && task.big) {
			this.send(this.conversation(task), "wake", say.forwarded(task, words), { taskId: task.id });
			this.event("forwarded", { taskId: task.id, title: task.title });
			return `已转给任务 #${id} 的对话。`;
		}
		const waiting = this.waitingReport(task);
		if (waiting?.kind === "ask") {
			const { question, options = [], reason } = waiting.payload;
			this.decide(task, { question, options: options.map((label, index) => ({ id: `option-${index + 1}`, label })), reason, answer: words, by_whom: "bot", status: "answered", answered_at: Date.now(), source: { reportId: waiting.id } });
			this.activate(task, { text: `回答：${words}\n\n按这个继续，做完用 task_report 汇报。`, fix: true });
			return `已回答任务 #${id}。`;
		}
		if (waiting) { this.giveBack(task, words); return `汇报 #${waiting.id} 还没判断，已按退回处理。`; }
		if (task.status === "running") { this.send(this.partner(task), "partner", `补充要求：${words}`, { taskId: task.id }); return `已告诉任务 #${id} 的伙伴。`; }
		if (task.status === "queued") { this.send(this.partner(task), "partner", `补充要求：${words}`, { taskId: task.id }); return `任务 #${id} 还在排队，开始后伙伴会看到。`; }
		need(task.status !== "awaiting_user", `任务 #${id} 在等用户选`);
		this.sendBack(task, words);
		return `已交给任务 #${id} 的伙伴继续改。`;
	},
	task_judge({ task: id, report: reportId, verdict, reason }, agent) {
		const task = this.owned(agent, id), waiting = this.waitingReport(task);
		need(waiting?.kind === "report" && waiting.id === Number(reportId), waiting ? `任务 #${id} 等着判断的是编号 ${waiting.id}，不是 ${reportId}` : `任务 #${id} 现在没有等着判断的汇报`);
		if (verdict === "pass") {
			need(waiting.payload.status === "done", "伙伴没有做完，不能通过。用 return 说明还要做什么，或用 ask_user 问用户");
			this.pass(task, waiting);
			const now = this.task(id);
			return now.status === "awaiting_merge" ? `任务 #${id} 通过，等用户合入。用一两句话告诉用户结果。` : now.status === "done" ? `任务 #${id} 已完成。把结果告诉用户。` : `任务 #${id} 这一步通过，已开始下一步。`;
		}
		this.giveBack(task, text(reason, "reason"));
		return this.task(id).status === "awaiting_user" ? `任务 #${id} 退回次数用完了，已转给用户决定。` : `任务 #${id} 已退回。`;
	},
	ask_user({ task: id, question, options, recommended, reason }, agent) {
		const task = this.owned(agent, id);
		need(LIVE.has(task.status), `任务 #${id} 已经${say.statusName(task.status)}`);
		need(options.length >= 2, "至少给两个选项");
		need(new Set(options.map((option) => option.id)).size === options.length, "选项的 id 不能重复");
		need(options.some((option) => option.id === recommended), "recommended 要是其中一个选项的 id");
		this.db.run("UPDATE reports SET state='handled' WHERE task_id=? AND state='waiting'", task.id);
		this.setTask(task.id, { status: "awaiting_user", notice: null });
		this.decide(task, { question: text(question, "question"), options, recommended, reason });
		return `已发给用户，等他选。任务 #${id} 会在他选好后继续，不用等。`;
	},
	task_stop({ task: id, all }, agent) {
		if (all) {
			need(agent.role === "main", "任务对话只能停自己的任务");
			for (const task of this.db.all("SELECT * FROM tasks")) this.stopTask(task);
			return "所有任务都停下了，分支都保留。";
		}
		this.stopTask(this.owned(agent, id));
		return `任务 #${id} 已停下，分支保留。`;
	},
	rule_set({ text: words, remove }) {
		if (remove !== undefined) { need(this.db.run("DELETE FROM rules WHERE id=?", Number(remove)).changes, `没有规则 ${remove}`); this.pushRules(); return "已删除这条规则。"; }
		this.remember(text(words, "text"));
		return "已记成规则。";
	},
	schedule_set({ title, when, script, prompt, project = null }) {
		parseWhen(when);
		text(script, "script");
		if (project) need(this.project(project), `没有项目 ${project}`);
		const problem = notACheck(script);
		if (problem) throw refuse(problem);
		need(this.canSandbox !== false, NEEDS_SANDBOX);
		const row = { when_text: when.trim(), script, prompt: text(prompt, "prompt"), project, enabled: true, next_run_at: nextRun(when, this.now()) };
		const existing = this.db.get("SELECT id FROM schedules WHERE title=?", text(title, "title"));
		const id = existing ? (this.db.update("schedules", existing.id, row), existing.id) : this.db.insert("schedules", { title: title.trim(), ...row });
		this.event("schedule", { scheduleId: id });
		return `${existing ? "已更新" : "已建好"}定时「${title}」，下次运行：${clockText(row.next_run_at)}。`;
	},
};
