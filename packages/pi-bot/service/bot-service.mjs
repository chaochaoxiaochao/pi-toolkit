// The bot service: the only writer of the ledger. It records, schedules, checks and merges. The bot's conversation runs in
// this process too, on pi-durable (bot.mjs). Every task has one agent: a Pi session in a Herdr tab of its project's workspace.
//
// Every request changes the ledger in one synchronous transaction, messages to the bot and to agents included. `pump()`
// then compares the ledger with the outside world (Herdr panes, connected agents, the bot's conversation, Git) and does
// what is missing. After a crash the next pump continues.
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Bot } from "./bot.mjs";
import { Choices, splitModel, usableModels } from "./models.mjs";
import { keepPrompts } from "./prompts.mjs";
import { addWorktree, branchExists, branchHead, checkoutOf, fastForward, git, head, ignored, isAncestor, mergeBase, newBranch, numstat, openRepository, rebasing, removeWorktree, trackedChanges, uncommitted, untracked, withCheckout } from "./git.mjs";
import { leavesTaskBranch, NO_PUSH_ENV, noRealCheck, notACheck } from "./guard.mjs";
import { helpers } from "./helpers.mjs";
import { Herdr } from "./herdr.mjs";
import { Ledger } from "./ledger.mjs";
import { names, namesAny, realName, saysAll, unclearStop } from "./names.mjs";
import { findReview } from "./review.mjs";
import { oneLine, Persona } from "./persona.mjs";
import { openPi } from "./pi.mjs";
import { createProject, expand, nestedRepositories, nestedWork, usualPlace } from "./projects.mjs";
import { listen, Peer, refuse, RpcError } from "./rpc.mjs";
import { run } from "./run.mjs";
import { NEEDS_SANDBOX, runCheckScript, sandboxArgs, sandboxWorks } from "./sandbox.mjs";
import { isLive, look, next, stateName, summary } from "./states.mjs";
import * as say from "./texts.mjs";
import { nextRun, parseWhen } from "./when.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const MINUTE = 60_000;
const CHECK_TIMEOUT = 20 * MINUTE;
const COMMAND_TIMEOUT = 10 * MINUTE;
/** An agent that shows no activity this long is stuck. */
const SILENT_LIMIT = 30 * MINUTE;
/** An agent that sits idle or blocked this long without a report is stuck. */
const IDLE_LIMIT = 3 * MINUTE;
/** Terminals that stay open with nothing to do. An older one is closed; its session reopens when somebody needs it. */
const KEPT_TABS = 5;
const AUTO_RETURN_LIMIT = 5;
/** How often one merge starts over because main moved during its check. */
const MERGE_ATTEMPTS = 5;
const DOING_INTERVAL = 3000;
const VERSION = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")).version;
/** What the phone and the service say to each other. The phone offers an update when its own number differs. */
const PROTOCOL = 3;
/** How much the phone gets at once: finished tasks, settled cards. */
const RECENT = { tasks: 60, cards: 60, decisions: 100 };
/** "OK" is no answer to a question with choices, even when a choice is called that. */
const YES = /^(可以|好|好的|行|嗯|是|同意|确认|ok|yes|合入|合并|推送|允许)$/i;
const json = (text, fallback) => text ? JSON.parse(text) : fallback;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const need = (value, message) => { if (!value) throw refuse(message); return value; };
const text = (value, name) => { if (typeof value !== "string" || !value.trim()) throw new RpcError(-32602, `${name} 不能为空`); return value.trim(); };

/** What a plan said. Its `at` is a step; on the page of a task `at` is the time, as for everything else there. */
const planSaid = (text) => { const { at: step, ...plan } = JSON.parse(text); return { ...plan, step }; };

class BranchGone extends Error {
	constructor(branch) { super(`任务分支 ${branch} 已经不在了。恢复这个分支，或者停下任务重新派。`); }
}

export class BotService {
	constructor({ home, config, session }) {
		this.home = home;
		this.config = config;
		mkdirSync(home, { recursive: true, mode: 0o700 });
		this.db = new Ledger(join(home, "ledger.db")); // puts what an earlier version left aside first
		mkdirSync(join(home, "tasks"), { recursive: true, mode: 0o700 });
		this.persona = new Persona(home);
		this.limitsFile = join(home, "context.json");
		this.choices = new Choices(join(home, "models.json"));
		if (this.choices.bot) this.config = { ...config, bot: { ...config.bot, ...this.choices.bot } };
		this.herdr = new Herdr(session);
		this.links = new Map(); // agent id -> { peer, busy, idleSince, activeAt, last }
		this.watchers = new Set();
		this.waiters = new Set(); // phones waiting for the next change
		this.chatRevision = 0;
		this.submissions = new Map(); // message id -> what pi-durable made of it, until the bot is through with it
		this.repairs = new Map(); // agent id -> recent restart times
		this.opened = new Map(); // agent id -> when the user last opened its terminal
		this.jobs = new Set(); // running side effects, by key
		this.holds = new Map(); // decision id -> resolve functions of blocked commands
		this.locks = new Map(); // project -> the last piece of work on its workspace
	}

	// ---- start and stop ----
	async start() {
		try { keepPrompts(this.home); } catch (error) { console.error(`没记下提示词的版本：${error.message}`); } // only a later look back needs it
		this.canSandbox = await sandboxWorks();
		if (!this.canSandbox) console.error(NEEDS_SANDBOX);
		for (const item of this.config.projects ?? []) {
			const project = typeof item === "string" ? { dir: item } : item, dir = expand(project.dir);
			const known = this.db.get("SELECT 1 FROM projects WHERE dir=?", dir);
			if (!known) await this.addProject({ name: basename(dir), ...project, dir }).catch((error) => console.error(`项目 ${dir}：${error.message}`));
		}
		await this.herdr.ensureServer();
		// Terminals of tasks that an update put aside.
		for (const { pane_id: pane } of this.db.all("SELECT pane_id FROM leftovers")) {
			await this.herdr.closePane(pane);
			this.db.run("DELETE FROM leftovers WHERE pane_id=?", pane);
		}
		this.pi = await openPi(this.persona.dir);
		await this.openBot({ file: join(this.home, "conversations.db"), config: this.config.bot, pi: this.pi });
		for (const row of this.db.all("SELECT * FROM decisions WHERE json_extract(source,'$.execute')='started'")) {
			const source = JSON.parse(row.source);
			// Pushing the same commit again changes nothing. A command may: it is reported, never repeated.
			if (row.kind === "push") this.db.update("decisions", row.id, { source: { ...source, execute: "wanted" } });
			else this.db.tx(() => this.confirmDone(this.task(row.task_id), row, source, `bot 服务在执行时停了，不确定有没有做完，不会自动再执行：${source.command}`));
		}
		this.agentServer = await listen(join(this.home, "agents.sock"), (socket) => this.agentPeer(socket));
		this.server = await listen(join(this.home, "bot.sock"), (socket) => {
			const peer = new Peer(socket, (method, params, from) => this.phone(method, params, from));
			socket.on("close", () => this.watchers.delete(peer));
		});
		this.timer = setInterval(() => this.pump(), 1000);
		this.clock = setInterval(() => this.tick(), 500);
		this.watchdog = setInterval(() => { void this.job("watch", () => this.watchPartners(), { quiet: true }); void this.job("rest", () => this.restTalk(), { quiet: true }); }, 30_000);
		this.pump();
	}
	async openBot(options) {
		this.bot = await Bot.open({ ...options, limits: existsSync(this.limitsFile) ? json(readFileSync(this.limitsFile, "utf8"), {}) : {}, persona: this.persona, host: { tool: (call) => this.tool(call), changed: () => { this.chatChanged(); this.pump(); } } });
		// Without its storage the bot cannot go on. The service manager starts the service again.
		void this.bot.failed.then((error) => { console.error(error); process.exit(1); });
	}
	async stop() {
		this.stopped = true;
		for (const timer of [this.timer, this.clock, this.watchdog]) clearInterval(timer);
		this.server?.close();
		this.agentServer?.close();
		await this.bot?.close();
		this.pi?.close();
		this.db.close();
	}

	// ---- reading the ledger ----
	task(id) { return need(this.db.get("SELECT * FROM tasks WHERE id=?", Number(id)), `没有任务 #${id}`); }
	project(name) { return this.db.get("SELECT * FROM projects WHERE name=?", name); }
	agent(id) { return this.db.get("SELECT * FROM agents WHERE id=?", id); }
	/** The agent of a task. A new session is a new row, so the last one counts. */
	partner(task) { return this.db.get("SELECT * FROM agents WHERE task_id=? ORDER BY id DESC", task.id); }
	/** A task and the ones it goes on from, newest first. */
	chain(task) {
		const all = [task];
		for (let id = task.parent_id; id;) { const older = this.db.get("SELECT * FROM tasks WHERE id=?", id); if (older) all.push(older); id = older?.parent_id; }
		return all;
	}
	/** The version of a task that the user means now. */
	newest(task) { for (;;) { const later = this.db.get("SELECT * FROM tasks WHERE parent_id=? ORDER BY id DESC", task.id); if (!later) return task; task = later; } }
	live() { return this.db.all("SELECT * FROM tasks ORDER BY id").filter((task) => isLive(task.status)).map((task) => ({ ...task, aliases: json(this.project(task.project)?.aliases, []) })); }
	/** Where the agent of a task works: its worktree, the project itself when it only reads, or a plain directory. */
	place(task) { return task.dir ?? (task.readonly ? this.project(task.project)?.dir : task.worktree); }
	report(row) { return row && { ...row, payload: JSON.parse(row.payload), evidence: JSON.parse(row.evidence) }; }
	waitingReport(task) { return this.report(this.db.get("SELECT * FROM reports WHERE task_id=? AND state='waiting' ORDER BY id DESC", task.id)); }
	lastReport(task) { return this.report(this.db.get("SELECT * FROM reports WHERE task_id=? AND kind='report' ORDER BY id DESC", task.id)); }
	pending(task, kind) { return this.db.all("SELECT * FROM decisions WHERE task_id=? AND status='pending' AND kind=? ORDER BY id", task.id, kind); }
	/** What the user said that the agent has not read yet. Such a task is not finished, whatever it reports. */
	unread(task) { return this.db.get("SELECT COUNT(*) AS n FROM outbox WHERE task_id=? AND (words IS NOT NULL OR kind='must') AND state IN ('pending','sent')", task.id).n > 0; }
	/** What the user settled about a task, also which commands: nobody must try those again. */
	decided(task, without = new Set()) {
		return this.db.all("SELECT * FROM decisions WHERE task_id=? AND status='answered' AND kind IN ('choice','confirm') ORDER BY id", task.id).filter((row) => { const { type, outbox } = JSON.parse(row.source); return !type && !without.has(outbox); })
			.map((row) => ({ question: row.kind === "confirm" ? row.question.split("\n").slice(1).join(" ") : row.question, answer: this.answerLabel(row) }));
	}
	wishes(task) { return this.db.all("SELECT words FROM outbox WHERE task_id=? AND words IS NOT NULL AND state<>'dropped' ORDER BY id", task.id).map((row) => row.words); }
	answerLabel(row) { return json(row.options, []).find((option) => option.id === row.answer)?.label ?? row.answer; }

	decisionView(row) {
		const source = JSON.parse(row.source), task = row.task_id && this.db.get("SELECT title, project, status FROM tasks WHERE id=?", row.task_id);
		return {
			id: row.id, taskId: row.task_id, title: task?.title ?? null, project: (task?.project ?? source.project) || null, kind: row.kind, type: source.type ?? null, question: row.question, options: json(row.options, []), recommended: row.recommended,
			reason: row.reason, status: row.status, answer: row.answer, answerLabel: this.answerLabel(row), createdAt: row.created_at, answeredAt: row.answered_at, closed: !!source.closed, execute: source.execute ?? null,
			change: row.kind === "choice" && row.status === "answered" && !!task && !source.type && !source.closed && isLive(task.status),
		};
	}
	/** What a working agent does right now. Only in memory: after a restart the next tool call tells it again. */
	doing(partner) { const link = partner?.state === "open" ? this.links.get(partner.id) : undefined; return link?.busy ? link.doing ?? null : link?.waiting ? "在等帮手" : null; }
	/** The phone names the report the user looked at. A newer one needs a look first. */
	sameReport(id, seen) {
		if (seen === undefined) return;
		const last = this.db.get("SELECT MAX(id) AS id FROM reports WHERE task_id=? AND kind='report'", this.task(id).id).id;
		need(last === seen, "刚有了新的结果，看过再定");
	}
	pushing(task) {
		const row = this.db.get("SELECT * FROM decisions WHERE task_id=? AND kind='push' ORDER BY id DESC", task.id);
		if (row?.status === "pending") return "wait";
		return { wanted: "now", started: "now", done: "done" }[row && JSON.parse(row.source).execute];
	}
	files(task, evidence) { return (evidence.files ?? []).map((path) => existsSync(path) || !task.worktree ? path : path.replace(task.worktree, this.project(task.project)?.dir)).filter((path) => existsSync(path)).map((path) => ({ path })); }
	taskView(row) {
		const partner = this.partner(row), last = this.lastReport(row), evidence = last?.evidence ?? {}, plan = JSON.parse(row.plan), base = this.project(row.project)?.base ?? "main";
		const repos = (evidence.repos ?? []).map(({ path, branch, commits, pushed }) => ({ path, branch, commits, pushed })), decisions = this.db.all("SELECT * FROM decisions WHERE task_id=? AND kind<>'memory' ORDER BY id", row.id).map((item) => this.decisionView(item));
		const task = {
			id: row.id, parent: row.parent_id, versions: this.chain(row).map((item) => item.id), title: row.title, goal: row.goal, status: row.status, project: row.project || null, base, branch: row.branch, worktree: row.worktree, readonly: !!row.readonly,
			started: !!partner?.started, paneId: partner?.state === "open" ? partner.pane_id : null, model: partner?.model ?? row.model, modelName: this.modelName(partner?.model ?? row.model), thinking: partner?.thinking ?? row.thinking, nextModel: this.nextModel(partner), context: partner?.context ?? null, session: { 1: "new", 2: "compact" }[row.fresh] ?? null, doing: this.doing(partner),
			steps: plan.map((step) => step.name), at: row.plan_at, clock: { worked: row.worked, since: row.since }, returns: row.returns, report: last?.payload ?? null, decisions,
			diff: JSON.parse(row.diff), notice: row.notice, merging: !!row.merge_requested, check: evidence.check ?? null, review: evidence.review ?? null, repos, files: this.files(row, evidence), createdAt: row.created_at, updatedAt: row.updated_at,
		};
		const answered = !decisions.some((item) => item.status === "pending" && item.kind !== "push");
		return { ...task, view: { ...look(row.status, { merging: task.merging, answered }), live: isLive(row.status), ...say.taskWords(task, { answered, pushing: this.pushing(row) }) } };
	}
	/** What a task brought, as the phone keeps it in the chat: a card to merge, or the result. */
	cardView(row) {
		const report = this.report(row), task = this.task(row.task_id), { evidence, payload } = report, view = this.taskView(task), merges = !!task.project && !task.readonly && !(evidence.repos?.length && !evidence.diff?.files);
		const { headline, summary: words, points = [], code = null, next: then = null, deviations } = payload;
		return {
			id: row.id, taskId: task.id, title: task.title, project: task.project || null, base: view.base, kind: merges ? "merge" : "done", headline: headline || oneLine(words ?? "").slice(0, 60), summary: headline ? words : "", points, code, next: then, deviations: deviations || null, readonly: !!task.readonly,
			notes: row.outcome ? [] : view.view.notes, notice: row.outcome === "again" ? null : task.notice, check: evidence.check ?? null, review: evidence.review ?? null, diff: evidence.diff ?? view.diff, repos: view.repos, files: this.files(task, evidence),
			clock: { worked: evidence.worked ?? task.worked }, at: row.shown_at, outcome: row.outcome, merging: !row.outcome && !!task.merge_requested,
		};
	}
	cards(limit = RECENT.cards) { return this.db.all("SELECT * FROM reports WHERE shown_at IS NOT NULL ORDER BY shown_at DESC LIMIT ?", limit).reverse().map((row) => this.cardView(row)); }
	/** What waits for the user, for the count on the phone and its notifications. */
	waiting(cards, decisions) {
		// The project in the title also keeps a short one clear of the bell Android draws after it, which takes taps.
		const title = (item) => item.title ? `${item.title} · ${item.project ?? "Bot"}` : "Bot";
		return [
			...cards.filter((card) => card.kind === "merge" && !card.outcome && !card.merging).map((card) => ({ key: `card:${card.id}`, target: `card-${card.id}`, taskId: card.taskId, at: card.at, title: title(card), text: `做好了，等你合入 ${card.base}` })),
			...decisions.filter((item) => item.status === "pending").map((item) => ({ key: `decision:${item.id}`, target: `decision-${item.id}`, taskId: item.taskId, decisionId: item.id, at: item.createdAt, title: title(item), text: item.question.split("\n")[0].slice(0, 160) })),
		].sort((a, b) => a.at - b.at);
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
	/** Changes what is known about a task, but not its state. */
	setTask(id, fields) {
		if ("status" in fields) throw new Error("状态只能经 move 改变");
		this.db.update("tasks", id, { ...fields, updated_at: Date.now() });
		this.event("task", { taskId: id });
	}
	/** Something happened to a task. The table in states.mjs says what it is now. The clock runs while somebody works. */
	move(id, happened, fields = {}) {
		const task = this.task(id), status = next(task.status, happened), now = Date.now(), works = ["running", "reviewing"].includes(status);
		const clock = works ? { since: task.since ?? now } : { since: null, worked: task.worked + (task.since ? now - task.since : 0) };
		this.db.update("tasks", id, { ...fields, ...clock, status, updated_at: now });
		this.event("task", { taskId: id, status });
	}
	/** One effect per key, however often the phone sends it. */
	once(method, key, work) {
		if (key === undefined) return this.db.tx(work);
		const mark = `${method}:${text(key, "key")}`;
		this.db.tx(() => {
			if (this.db.get("SELECT 1 FROM calls WHERE key=?", mark)) return;
			work();
			this.db.run("INSERT INTO calls(key, result, at) VALUES(?,'{}',?)", mark, Date.now());
		});
	}
	/** What people call a model. */
	modelName(name) {
		if (!name) return null;
		const { provider, id } = splitModel(name);
		return this.pi?.models?.getModel?.(provider, id)?.name ?? id;
	}
	/** The model an agent changes to once it rests, for the phone. */
	nextModel(partner) { const want = json(partner?.want, null); return want && { ...want, modelName: this.modelName(want.model) }; }
	/** Asks the session of a task to change its model. It does so once, when it rests; later changes in its terminal stand. */
	askModel(partner) { const want = json(partner?.want, null); if (want) this.links.get(partner.id)?.peer.notify("model", want); }
	newPartner(taskId, sessionFile = null) {
		return this.db.insert("agents", { task_id: taskId, session_id: randomUUID(), session_file: sessionFile, token: randomBytes(24).toString("hex"), created_at: Date.now() });
	}
	/** Queues text for an agent. `words` are the user's own, when it has any. A report counts only after such words, and after what `must` be read. */
	send(partner, body, taskId, words = null, { must = false } = {}) { return this.db.insert("outbox", { agent_id: partner.id, kind: must ? "must" : "partner", text: body, words, task_id: taskId, created_at: Date.now() }); }
	/** Queues text for the bot. `kind`: said (the user's words), wake (needs work), note and answered (no reply). `origin` is the user's message it is about. */
	tell(kind, body, { taskId = null, reportId = null, dedupe = null, project = null, origin = null } = {}) {
		return this.db.insert("messages", { kind, text: body, task_id: taskId, report_id: reportId, dedupe, project, origin, created_at: Date.now() });
	}
	/** A line on the task's page. */
	log(taskId, kind, body, dedupe = null) {
		if (dedupe && this.db.get("SELECT 1 FROM says WHERE dedupe=?", dedupe)) return;
		this.db.insert("says", { task_id: taskId, kind, text: body, dedupe, at: Date.now() });
		this.chatChanged();
	}
	decide(task, fields) {
		const id = this.db.insert("decisions", { task_id: task?.id ?? null, kind: "choice", status: "pending", created_at: Date.now(), ...fields });
		this.event("decision", { taskId: task?.id ?? null, decisionId: id });
		return id;
	}

	// ---- task state ----
	// ---- task state ----
	slots() {
		return this.db.get(`SELECT COUNT(*) AS n FROM tasks WHERE status IN ('running','reviewing') OR (status='awaiting_user' AND EXISTS(SELECT 1 FROM decisions WHERE task_id=tasks.id AND kind='confirm' AND status='pending'))`).n;
	}
	/** Gives the agent more to do. The task waits in the queue when every slot is taken. */
	activate(task, body, { words, must, round = false } = {}) {
		const id = this.send(this.partner(task), body, task.id, words, { must });
		this.db.run("UPDATE reports SET state='handled', outcome=CASE WHEN shown_at IS NOT NULL AND outcome IS NULL THEN 'again' ELSE outcome END WHERE task_id=?", task.id);
		if (task.status !== "running") this.move(task.id, "assign", { queued_at: task.queued_at ?? Date.now(), notice: null, merge_requested: null });
		if (round) this.db.update("tasks", task.id, { round_at: Date.now(), auto_returns: 0 });
		this.fillSlots();
		return id;
	}
	fillSlots() {
		for (let free = this.config.maxPartners - this.slots(); free > 0; free--) {
			const first = this.db.get("SELECT * FROM tasks WHERE status='queued' ORDER BY queued_at, id");
			if (!first) return;
			this.move(first.id, "start", { queued_at: null });
			const partner = this.partner(first);
			this.db.update("agents", partner.id, { state: "open" });
			const link = this.links.get(partner.id);
			if (link) link.activeAt = Date.now();
		}
	}
	/** A terminal stays open when its task is over, like any tab. Only the ones used last do: each is a whole Pi. */
	trimTabs() {
		const idle = this.db.all("SELECT * FROM agents WHERE state='open'").map((agent) => ({ agent, task: this.task(agent.task_id), link: this.links.get(agent.id) }))
			.filter(({ task, link }) => !["running", "reviewing"].includes(task.status) && !link?.busy && !link?.waiting && !this.pending(task, "confirm").length);
		const used = ({ agent, task }) => Math.max(task.updated_at, this.opened.get(agent.id) ?? 0);
		for (const { agent } of idle.sort((a, b) => used(b) - used(a)).slice(KEPT_TABS)) this.closeAgent(agent);
	}
	/** Opens the terminal of a task for the user, also of one that is over. */
	openTerminal(id) {
		const task = this.newest(this.task(id)), partner = this.partner(task);
		need(partner?.started, `任务 #${id} 还没开始，没有终端`);
		this.opened.set(partner.id, Date.now());
		if (partner.state === "open") return;
		need(partner.session_file && existsSync(partner.session_file), "电脑上没有这件事的会话记录了");
		need(!task.project || this.project(task.project), `项目 ${task.project} 已经移除，终端打不开了`);
		this.repairs.delete(partner.id);
		this.db.update("agents", partner.id, { state: "open" });
	}
	/**
	 * The user's words about a task, straight to its agent. They never answer a question: that one goes on waiting, and the
	 * agent reads both once it is answered. A finished task goes on as a new version. Returns the task that got them.
	 */
	wish(named, words, { message } = {}) {
		const task = this.newest(named);
		if (!isLive(task.status)) return this.goOn(task, words, { message });
		const open = this.db.all("SELECT * FROM decisions WHERE task_id=? AND status='pending'", task.id), asks = open.filter((row) => !JSON.parse(row.source).type);
		let outbox;
		if (task.status === "awaiting_user" && asks.length) outbox = this.send(this.partner(task), say.wish(words), task.id, words);
		else {
			for (const row of open) this.settleDecision(row, "你直接说了怎么做");
			outbox = this.activate(this.task(task.id), say.wish(words), { words, round: task.status !== "running" });
		}
		this.log(task.id, "user", words);
		this.route(message, task.id, "continue", { outbox });
		this.event("task", { taskId: task.id });
		return this.task(task.id);
	}
	route(message, taskId, how, { made = false, outbox = null } = {}) {
		if (!message) return;
		this.db.run("INSERT OR REPLACE INTO routes(message, task_id, how, made, outbox_id) VALUES(?,?,?,?,?)", message, taskId, how, made ? 1 : 0, outbox);
		this.chatChanged();
	}
	/** Makes a task and its agent. `from` is the finished task it goes on from: its agent comes along, with its session, terminal and directory. */
	create({ title, goal, project, dir = null, readonly = false, review = false, model = null, name, from, words = goal, message, how = "new" }) {
		// A session holds what is known about its project. It never goes on in another one.
		need(!from || (from.store ?? null) === (project?.store ?? null), "它属于另一个项目，不能接着做，当成新的事派");
		const now = Date.now();
		const id = this.db.insert("tasks", { title, goal, status: "queued", project: project?.name ?? "", store: project?.store, parent_id: from?.id, readonly, review: review && !!project && !readonly, model: model ?? from?.model ?? (from ? undefined : this.choices.tasks?.model), thinking: model ? undefined : from ? from.thinking : this.choices.tasks?.thinking, round_at: now, queued_at: now, created_at: now, updated_at: now });
		const short = this.shortName(name ?? title, id);
		const writes = !!project && !readonly, stopped = from?.status === "stopped" && !!from.base_commit;
		// The directory stays the same. What a stop left goes on where it was; after a merge the work gets a branch of its own.
		if (writes) this.db.update("tasks", id, { worktree: from?.worktree, ...(from?.worktree && stopped ? { branch: from.branch, base_commit: from.base_commit } : { branch: `bot/${short}` }) });
		else if (!project) this.db.update("tasks", id, { dir: dir ?? from?.dir ?? join(this.home, "files", short) });
		mkdirSync(join(this.home, "tasks", String(id)), { recursive: true, mode: 0o700 });
		const old = from && this.partner(from), stored = !!old?.session_file && existsSync(old.session_file);
		// Pi finds a session by its directory, and a running one keeps its model: with another of these it goes on in a copy.
		// A running one may not be stored yet: Pi writes it with the first whole answer, and for AGY that is a whole turn.
		const same = !!old?.started && from.fresh !== 1 && (stored || this.links.has(old.id)) && this.place(this.task(id)) === this.place(from) && !!readonly === !!from.readonly && (!model || model === from.model);
		const kept = same || stored && from.fresh !== 1;
		// What never reached the old session is not in it. Then it is told everything again.
		const remembers = kept && !this.db.get("SELECT 1 FROM outbox WHERE task_id=? AND state<>'done'", from.id);
		const before = from && say.story({ task: from, remembers, moved: writes && !!from.worktree && !stopped, decisions: this.chain(from).reverse().flatMap((task) => this.decided(task)), report: this.lastReport(from)?.payload });
		if (from?.fresh === 2 && kept) this.db.update("tasks", id, { fresh: 2 });
		if (same) {
			this.collectReports(old); // one that nobody read yet belongs to the round before
			this.db.run("UPDATE outbox SET state='dropped' WHERE agent_id=? AND state IN ('pending','sent')", old.id);
			this.db.update("agents", old.id, { task_id: id });
		} else {
			this.closeAgent(old);
			this.newPartner(id, kept ? old.session_file : null);
		}
		if (from) this.log(id, "event", kept ? "接着上次的会话" : "新会话，带上了之前的摘要");
		else this.log(id, "event", project ? "新会话，读了项目规矩" : "新会话");
		this.log(id, "user", words);
		const outbox = this.activate(this.task(id), say.dispatchText(this.task(id), { before, resumed: kept, preferences: this.persona.memory(), memory: json(project?.memory, []) }), { must: same });
		this.route(message, id, how, { made: true, outbox });
		return this.task(id);
	}
	goOn(task, words, { message } = {}) {
		const project = task.project ? need(this.project(task.project), `项目 ${task.project} 已经移除，不能接着做`) : undefined;
		return this.create({ title: task.title, goal: words, project, readonly: !!task.readonly && !!project, review: !!task.review, from: task, words, message, how: "continue" });
	}
	/** The user is choosing, or has chosen, where these words go: the model does not route them any more. */
	settledByUser(message, spoke) {
		if (!spoke || !message) return;
		need(!this.db.get("SELECT moved FROM messages WHERE id=?", message)?.moved, "用户自己改过这句算在哪件事里，不要再转");
		need(!this.db.get("SELECT 1 FROM decisions WHERE json_extract(source,'$.type')='which' AND json_extract(source,'$.message')=?", message), "已经弹卡片问用户这句说的是哪件，等他选");
	}
	/** Moves the user's words to another task, or makes them a new one. The old agent never sees them, or is told to take them back. */
	moveWords({ message, task: target, from }) {
		const row = need(this.db.get("SELECT * FROM messages WHERE id=? AND kind='said'", Number(message)), "找不到这句话");
		const routes = this.db.all("SELECT * FROM routes WHERE message=? ORDER BY task_id", row.id);
		need(from !== undefined || routes.length <= 1, "这句话分成了几件事，先选要改哪一件");
		const route = need(from === undefined ? routes[0] : routes.find((item) => item.task_id === Number(from)), "这句话没有交给哪件事");
		const old = this.task(route.task_id), sent = route.outbox_id && this.db.get("SELECT * FROM outbox WHERE id=?", route.outbox_id);
		const to = target ? this.newest(this.task(target)) : undefined, words = routes.length > 1 ? sent?.words ?? old.goal : row.text;
		need(to?.id !== old.id, `它现在就算在「${old.title}」里`);
		const there = to && routes.find((item) => item.task_id === to.id), same = there && (this.db.get("SELECT words FROM outbox WHERE id=?", there.outbox_id)?.words ?? to.goal) === words;
		this.db.run("DELETE FROM routes WHERE message=? AND task_id=?", row.id, old.id);
		this.db.update("messages", row.id, { moved: 1 });
		const others = this.db.get("SELECT 1 FROM routes WHERE task_id=?", old.id) || this.db.get("SELECT 1 FROM outbox WHERE task_id=? AND words IS NOT NULL AND state<>'dropped' AND id IS NOT ?", old.id, route.outbox_id);
		if (route.made && !others) this.stopTask(old);
		else if (!route.made && sent?.state === "pending") {
			this.db.update("outbox", sent.id, { state: "dropped" });
			// The words were the only reason to go on after a report: have it reported again.
			const now = this.task(old.id), last = this.lastReport(old), waits = this.db.get("SELECT 1 FROM outbox WHERE task_id=? AND state IN ('pending','sent')", old.id);
			if (["queued", "running"].includes(now.status) && last?.outcome === "again" && !waits) this.activate(now, say.NOTHING_NEW);
		} else if (isLive(this.task(old.id).status)) {
			// It has read them: they are no longer part of what it is measured by, and it has to read that first.
			if (sent && !route.made) this.db.update("outbox", sent.id, { words: null });
			if (this.pending(old, "choice").length || this.pending(old, "confirm").length) this.send(this.partner(old), say.retracted(words), old.id, null, { must: true });
			else this.activate(this.task(old.id), say.retracted(words), { round: true, must: true });
		}
		this.log(old.id, "event", `这句不算这件事的：${words}`);
		if (same) return;
		if (to) this.wish(to, words, { message: row.id });
		else this.tell("wake", say.asNew(words, old.title), { origin: row.id });
	}
	sendBack(task, reason, words) { this.activate(task, say.returned(reason), { round: true, words }); }
	autoReturn(task, reason, detail) {
		if (task.auto_returns + 1 >= AUTO_RETURN_LIMIT) {
			this.db.run("UPDATE reports SET state='handled' WHERE task_id=? AND state='checking'", task.id);
			this.stuck(task, `改了 ${AUTO_RETURN_LIMIT} 次还是不行：${reason}`);
			return;
		}
		this.db.update("tasks", task.id, { auto_returns: task.auto_returns + 1 });
		this.activate(task, say.returned(detail ? `${reason}\n${detail}` : reason));
	}
	/** The bot has to look into it. The task keeps its branch and session. */
	stuck(task, why) {
		const last = this.links.get(this.partner(task)?.id)?.last;
		this.move(task.id, "stuck", { notice: why });
		this.tell("wake", say.stuckWake(task, why, last?.slice(-1500)), { taskId: task.id });
		this.fillSlots();
	}
	closeAgent(agent) { if (agent && agent.state !== "closed") this.db.update("agents", agent.id, { state: "closed" }); }
	/** The task is over: leave one line in the conversation. Its terminal stays. */
	finish(task, how) {
		this.tell("note", say.finishedNote(task, how, how.startsWith("已停下") ? undefined : this.lastReport(task)?.payload), { taskId: task.id });
		// A card that asks which of several to stop has nothing left to ask when all of them are over.
		for (const row of this.db.all("SELECT * FROM decisions WHERE status='pending' AND json_extract(source,'$.type')='stop'")) {
			if (!json(row.options, []).some(({ id }) => id.startsWith("task-") && isLive(this.db.get("SELECT status FROM tasks WHERE id=?", Number(id.slice(5)))?.status ?? "done"))) this.settleDecision(row, "都已经结束了");
		}
		this.fillSlots();
	}
	/** Where the work is that lies in repositories inside the project, for the user. */
	innerWork(task) {
		const repos = this.lastReport(task)?.evidence.repos;
		return repos?.length ? `改动在这些仓库的分支上：\n${repos.map((repo) => `${repo.path}：${repo.branch || repo.to.slice(0, 10)}${repo.pushed ? "，已推送" : "，还没推送"}`).join("\n")}\n目录保留在 ${task.worktree}` : null;
	}
	/** `reason` is why the bot let it through. Without one the user did. */
	pass(task, report, reason) {
		need(!this.unread(task), "用户又补充了要求，它还没看到，先不能通过");
		const finished = task.readonly || task.dir, where = this.innerWork(task), nothing = where && !JSON.parse(this.task(task.id).diff).files;
		// Work in repositories inside the project has nothing to merge here. It stays on their branches, and the directory stays too.
		this.move(task.id, finished || nothing ? "finish" : "pass", { notice: where });
		this.db.update("reports", report.id, { state: "handled", shown_at: Date.now(), evidence: { ...report.evidence, worked: this.task(task.id).worked, ...(reason ? { passed: reason } : {}) } });
		if (finished || nothing) this.finish(this.task(task.id), "做完了");
		else this.fillSlots();
	}
	giveBack(task, reason) {
		if (task.returns < task.return_limit) {
			this.db.update("tasks", task.id, { returns: task.returns + 1 });
			return this.sendBack(task, reason);
		}
		this.move(task.id, "ask_user");
		this.decide(task, {
			question: `改了 ${task.returns} 次还没达到要求，怎么办？`,
			options: [{ id: "again", label: "再改一次", detail: `还差：${reason}` }, { id: "accept", label: "就这样，可以了" }, { id: "stop", label: "停下", detail: "改动都留着" }],
			recommended: "again", source: { type: "limit", reason },
		});
		this.fillSlots();
	}
	stopTask(task) {
		if (!isLive(task.status)) return;
		for (const row of this.db.all("SELECT * FROM decisions WHERE task_id=? AND status='pending'", task.id)) this.settleDecision(row, "已停下，不用选了");
		for (const table of ["outbox", "messages"]) this.db.run(`UPDATE ${table} SET state='dropped' WHERE state='pending' AND task_id=?`, task.id);
		for (const { id } of this.db.all("SELECT id FROM messages WHERE state='sent' AND task_id=?", task.id)) if (this.submissions.has(id)) void this.bot.withdraw(this.submissions.get(id)).catch((error) => console.error(error));
		this.db.run("UPDATE reports SET state='handled', outcome=CASE WHEN shown_at IS NOT NULL AND outcome IS NULL THEN 'stopped' ELSE outcome END WHERE task_id=?", task.id);
		this.move(task.id, "stop", { queued_at: null, merge_requested: null, notice: null });
		this.log(task.id, "event", "停下了，改动都留着");
		// Only without its process it has stopped for sure.
		for (const agent of this.db.all("SELECT * FROM agents WHERE task_id=?", task.id)) this.closeAgent(agent);
		this.finish(this.task(task.id), "已停下，改动都留着");
	}
	/** Asks which task to stop. One card at a time, however often the user says it. */
	askStop() {
		const live = this.live(), options = [...live.map((task) => ({ id: `task-${task.id}`, label: task.title, detail: [task.project, this.taskView(task).view.words].filter(Boolean).join(" · ") })), { id: "all", label: "全部停下", detail: "改动都留着" }];
		const open = this.db.get("SELECT * FROM decisions WHERE status='pending' AND json_extract(source,'$.type')='stop'");
		if (open) { this.db.update("decisions", open.id, { options }); this.event("decision", { decisionId: open.id }); }
		else this.decide(null, { question: "停哪件？", reason: "停下的改动会留着，随时能接着做。", options, source: { type: "stop" } });
	}
	askWhich(ids, { message, said }) {
		const tasks = [...new Set(ids.map((id) => this.newest(this.task(id)).id))].map((id) => this.task(id));
		this.decide(null, {
			question: "这句说的是哪件？", reason: `“${said}”`, source: { type: "which", message, words: said },
			options: [...tasks.map((task) => ({ id: `task-${task.id}`, label: task.title, detail: [task.project, this.taskView(task).view.words].filter(Boolean).join(" · ") })), { id: "new", label: "新的事" }],
		});
	}
	settleDecision(row, answer) {
		this.db.update("decisions", row.id, { status: "answered", answer, answered_at: Date.now(), source: { ...JSON.parse(row.source), closed: true } });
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
	saveProject({ name, dir, store, base, aliases = [], check = null, setup = null }) {
		// Another repository under the same name is another project: nothing remembered about the first one applies.
		if (this.project(name) && this.project(name).store !== store) this.db.run("DELETE FROM projects WHERE name=?", name);
		const known = this.project(name), command = check || known?.check_cmd || null;
		this.db.run("INSERT INTO projects(name, dir, store, aliases, check_cmd, setup_cmd, check_by, base) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET dir=excluded.dir, store=excluded.store, aliases=excluded.aliases, check_cmd=excluded.check_cmd, setup_cmd=excluded.setup_cmd, check_by=excluded.check_by, check_since=CASE WHEN excluded.check_by='user' THEN NULL ELSE check_since END, base=excluded.base",
			name, dir, store, JSON.stringify(aliases), command, setup || null, check ? "user" : known?.check_by ?? null, base);
		this.event("project");
		return this.projectView(this.project(name));
	}
	async addProject({ name, dir, aliases = [], check = null, setup = null }) {
		const { root, store, base } = await openRepository(text(dir, "dir")).catch((error) => { throw refuse(`${dir} 不是能用的 Git 仓库：${error.message}`); });
		await head(root).catch(() => { throw refuse(`${root} 还没有提交`); });
		const known = this.project(text(name, "name"));
		need(!known || known.store === store || !this.db.all("SELECT status FROM tasks WHERE project=?", known.name).some((task) => isLive(task.status)), `${name} 还有没结束的任务，不能换成另一个仓库`);
		return this.saveProject({ name: name.trim(), dir: root, store, base, aliases, check, setup });
	}
	requestMerge(id) {
		const task = this.task(id);
		if (task.status === "merged") return task;
		need(task.status === "awaiting_merge", `「${task.title}」现在是“${stateName(task.status)}”，不能合入`);
		need(!this.unread(task), "你又补充了要求，改完再合入");
		if (!task.merge_requested) this.setTask(task.id, { merge_requested: Date.now(), notice: null });
		return this.task(id);
	}
	/** The user's choice on a card. */
	answer({ id, option, text: words }) {
		const row = need(this.db.get("SELECT * FROM decisions WHERE id=?", Number(id)), `没有决定 ${id}`);
		need(row.status === "pending", "这件事已经定了");
		const { chosen, reply } = this.choice(row, option, words), source = JSON.parse(row.source), task = row.task_id ? this.task(row.task_id) : undefined;
		if (["confirm", "push"].includes(row.kind)) need(chosen, "这张卡片要点按钮");
		this.db.update("decisions", row.id, { status: "answered", answer: chosen ? chosen.id : reply, answered_at: Date.now() });
		this.event("decision", { taskId: row.task_id, decisionId: row.id });
		if (row.kind === "push") this.db.update("decisions", row.id, { source: { ...source, execute: chosen.id === "allow" ? "wanted" : "denied" } });
		else if (row.kind === "confirm") {
			this.db.update("decisions", row.id, { source: { ...source, execute: chosen.id === "allow" ? "wanted" : "denied" } });
			if (chosen.id === "deny") this.confirmDone(task, row, source, `用户拒绝了，没有执行：${source.command}`);
		} else if (source.type === "stop") {
			need(chosen, "点一下要停哪件");
			for (const item of chosen.id === "all" ? this.live() : [this.task(chosen.id.slice(5))]) this.stopTask(item);
		} else if (source.type === "which") {
			if (chosen && chosen.id !== "new") this.wish(this.task(chosen.id.slice(5)), source.words, { message: source.message });
			else this.tell("wake", say.asNew(chosen ? source.words : `${source.words}（他补充：${reply}）`), { origin: source.message });
		} else if (source.type === "error" && chosen?.id === "retry") {
			if (source.messageId) {
				// The bot has given up on that message, so it gets a new one with the same text.
				const { kind, text: body, report_id: reportId, origin } = this.db.get("SELECT * FROM messages WHERE id=?", source.messageId);
				this.tell(kind, body, { taskId: task.id, reportId, origin });
				this.goBack(task, source.status);
			} else if (this.db.get("SELECT state FROM outbox WHERE id=?", source.outboxId)?.state === "done") this.activate(task, say.RETRY); // it has the words, only no answer
			else {
				this.db.update("outbox", source.outboxId, { state: "pending" });
				this.move(task.id, "assign", { queued_at: Date.now(), notice: null });
				this.fillSlots();
			}
		} else if (chosen?.id === "stop" && source.type) this.stopTask(task);
		else if (source.type === "limit" && chosen?.id === "accept") this.pass(task, this.lastReport(task));
		else if (source.type === "limit" && chosen?.id === "again") {
			this.db.update("tasks", task.id, { returns: task.returns + 1, return_limit: task.returns + 1 });
			this.sendBack(this.task(task.id), source.reason);
		} else if (source.type === "judge" && chosen?.id === "pass") this.pass(task, this.lastReport(task));
		else if (task && isLive(task.status)) {
			const outbox = this.activate(task, say.decidedText(row.question, [chosen?.label ?? reply, chosen?.detail].filter(Boolean).join("。")));
			this.db.update("decisions", row.id, { source: { ...source, outbox } });
		}
		return this.db.get("SELECT * FROM decisions WHERE id=?", row.id);
	}
	choice(row, option, words) {
		const chosen = option === undefined ? undefined : need(json(row.options, []).find((item) => item.id === option), `没有选项 ${option}`);
		return { chosen, reply: chosen ? chosen.label : text(words, "option 或 text") };
	}
	/** Another answer to a question of an agent that is still at it. */
	changeAnswer({ id, option, text: words }) {
		const row = need(this.db.get("SELECT * FROM decisions WHERE id=?", Number(id)), `没有决定 ${id}`), source = JSON.parse(row.source);
		need(this.decisionView(row).change, "这个答案不能再改了，直接说要改什么就行");
		const { chosen, reply } = this.choice(row, option, words), answer = chosen ? chosen.id : reply;
		if (answer === row.answer) return;
		const task = this.task(row.task_id), told = source.outbox && this.db.get("SELECT state FROM outbox WHERE id=?", source.outbox)?.state !== "pending", full = [chosen?.label ?? reply, chosen?.detail].filter(Boolean).join("。");
		if (!told) this.db.update("outbox", source.outbox, { state: "dropped" });
		const body = (told ? say.changedText : say.decidedText)(row.question, full);
		// Another question may wait by now; it goes on waiting.
		const outbox = this.pending(task, "choice").length || this.pending(task, "confirm").length ? this.send(this.partner(task), body, task.id, null, { must: true }) : this.activate(task, body, { round: true, must: true });
		this.db.update("decisions", row.id, { answer, answered_at: Date.now(), source: { ...source, outbox } });
		this.event("decision", { taskId: task.id, decisionId: row.id });
	}
	/** Back to where the task was before a card, unless another card still waits or the task has gone on. */
	goBack(task, status) {
		if (this.task(task.id).status !== "awaiting_user" || status === "awaiting_user" || this.db.get("SELECT 1 FROM decisions WHERE task_id=? AND status='pending'", task.id)) return;
		this.move(task.id, `back:${status}`, { notice: null });
	}
	/** The command ran or was refused. An agent still waiting on it gets the result as its tool result. */
	confirmDone(task, row, source, message) {
		this.db.update("decisions", row.id, { source: { ...JSON.parse(this.db.get("SELECT source FROM decisions WHERE id=?", row.id).source), ...(source.execute ? { execute: "done" } : {}), result: message } });
		this.goBack(task, source.status);
		if (this.release(row.id, message)) return;
		if (["running", "reviewing"].includes(this.task(task.id).status)) this.send(this.partner(task), message, task.id);
		else this.setTask(task.id, { notice: message.slice(0, 300) });
	}
	/** One short line, for one project or for all. The phone shows a card with a way back. */
	remember(words, name) {
		const line = oneLine(words), project = name ? need(this.findProject(name), `没有项目“${name}”`) : undefined;
		if (project) {
			const memory = JSON.parse(project.memory);
			if (!memory.includes(line)) this.db.run("UPDATE projects SET memory=? WHERE name=?", JSON.stringify([...memory, line]), project.name);
		} else this.persona.remember(line);
		this.decide(null, { kind: "memory", question: line, status: "answered", answered_at: Date.now(), source: { project: project?.name ?? null } });
	}
	forget(line, name) {
		if (!name) this.persona.forget(line);
		else { const memory = JSON.parse(need(this.project(name), `没有项目 ${name}`).memory); this.db.run("UPDATE projects SET memory=? WHERE name=?", JSON.stringify(memory.filter((item) => item !== line)), name); }
		this.event("memory");
	}
	findProject(name) { return this.project(name) ?? this.db.all("SELECT * FROM projects").find((row) => JSON.parse(row.aliases).includes(name)); }
	/** The page of a task: what the user and the agent said, and the questions between them. Earlier versions stand above. */
	taskTalk(id) {
		const newest = this.newest(this.task(id)), all = this.chain(newest).reverse();
		const log = all.flatMap((task) => [
			...this.db.all("SELECT * FROM says WHERE task_id=? AND kind<>'plan' ORDER BY id", task.id).map((row) => ({ id: `s${row.id}`, kind: row.kind, text: row.kind === "agent" ? say.withoutTools(row.text) : row.text, at: row.at })).filter((row) => row.text),
			...this.db.all("SELECT * FROM decisions WHERE task_id=? AND kind IN ('choice','confirm') ORDER BY id", task.id).map((row) => ({ id: `d${row.id}`, kind: "ask", at: row.created_at, decision: this.decisionView(row) })),
			...this.db.all("SELECT * FROM reports WHERE task_id=? AND shown_at IS NOT NULL ORDER BY id", task.id).map((row) => ({ id: `r${row.id}`, kind: "result", at: row.shown_at, card: this.cardView(row) })),
		]).sort((a, b) => a.at - b.at);
		const place = this.place(newest), plan = JSON.parse(newest.plan), found = place && existsSync(place) ? helpers(place, newest.created_at) : [];
		return { task: newest.id, versions: all.map((task) => task.id), log: log.slice(-200), talk: all.flatMap((task) => this.dialogue(task)).sort((a, b) => a.at - b.at).slice(-200), helpers: found.map((item) => ({ ...item, step: Math.max(0, plan.findLastIndex((step) => step.began && step.began <= item.at)) })) };
	}
	/**
	 * What went back and forth between the bot and the agent of one task, in full. `side` is who spoke: `bot` and `user` told
	 * the agent something, `agent` answered with its steps, questions and reports.
	 */
	dialogue(task) {
		const decisions = this.db.all("SELECT * FROM decisions WHERE task_id=? AND kind IN ('choice','confirm') ORDER BY id", task.id), sources = decisions.map((row) => JSON.parse(row.source));
		// An answer stands on the card of its question, and the user's own words are in `says`, also that they were taken back.
		const told = this.db.all("SELECT * FROM outbox WHERE task_id=? AND words IS NULL AND state<>'dropped' ORDER BY id", task.id).filter((row) => !row.text.startsWith(say.RETRACTED) && !sources.some((source) => source.outbox === row.id || source.result === row.text));
		const says = this.db.all("SELECT * FROM says WHERE task_id=? ORDER BY id", task.id).map((row) => row.kind === "agent" ? { ...row, text: say.withoutTools(row.text) } : row).filter((row) => row.text), asked = says.find((row) => row.kind === "user")?.at ?? 0;
		return [
			...told.map((row) => ({ id: `o${row.id}`, side: "bot", kind: row.text.startsWith(`任务 #${task.id}：`) ? "dispatch" : row.text.startsWith("退回：") ? "return" : "note", text: row.text.startsWith(`任务 #${task.id}：`) ? task.goal : row.text.replace(/^退回：/, "").split("\n\n")[0], full: row.text, at: Math.max(row.created_at, asked + 1) })), // after the words that led to it
			...says.map((row) => ({ id: `s${row.id}`, side: { user: "user", event: "event" }[row.kind] ?? "agent", kind: row.kind, ...(row.kind === "plan" ? planSaid(row.text) : { text: row.text }), at: row.at })),
			...decisions.map((row) => ({ id: `d${row.id}`, side: JSON.parse(row.source).type ? "bot" : "agent", kind: "ask", at: row.created_at, decision: this.decisionView(row) })),
			...this.db.all("SELECT * FROM reports WHERE task_id=? AND kind='report' ORDER BY id", task.id).flatMap((row) => {
				const { status, headline, summary: words, points = [], verification = "", deviations = "" } = JSON.parse(row.payload);
				const report = { id: `r${row.id}`, side: "agent", kind: "report", at: row.created_at, report: { status, headline: headline ?? "", summary: words ?? "", points, verification, deviations }, checking: row.state === "waiting", card: row.shown_at ? this.cardView(row) : null };
				return row.shown_at ? [report, { id: `p${row.id}`, side: "bot", kind: "pass", text: "核对过了，没问题。", reason: JSON.parse(row.evidence).passed ?? "", at: Math.max(row.shown_at, row.created_at + 1) }] : [report];
			}),
		];
	}
	async chat({ task: id, limit = 200 }) {
		if (id) return this.taskTalk(id);
		const messages = await this.bot.messages(this.bot.main.id, limit);
		// What the user said and the bot has not got to yet. Once it has, the message is in the conversation.
		const waiting = this.db.all("SELECT * FROM messages WHERE kind IN ('said','answered') AND state IN ('pending','sent') ORDER BY id").filter((row) => !messages.some((item) => item.message === row.id)).map((row) => ({ id: `waiting-${row.id}`, role: "user", text: row.kind === "answered" ? json(row.about).words : row.text, at: row.created_at, message: row.id }));
		const routes = this.db.all("SELECT routes.*, tasks.title, tasks.project FROM routes JOIN tasks ON tasks.id=routes.task_id ORDER BY message DESC, task_id DESC LIMIT 300").reverse().map((row) => ({ message: row.message, taskId: row.task_id, title: row.title, project: row.project || null, how: row.how }));
		// The key the phone sent it with: that is how it knows its own words again.
		const keyed = [...messages, ...waiting].map((item) => item.role === "user" ? { ...item, key: this.db.get("SELECT dedupe FROM messages WHERE id=?", item.message)?.dedupe?.slice("said-".length) ?? null } : item);
		return { messages: keyed, routes, busy: this.bot.state().busy };
	}
	/** Whether the bot is at the user's own words, so that the user can cut it short. */
	answering() { return this.db.all("SELECT id FROM messages WHERE kind='said' AND state='sent'").some(({ id }) => this.submissions.has(id)); }

	// ---- requests from agents (agents.sock) ----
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
	hello(agent, { sessionFile, sessionId, pid, idle, waiting = false, delivered = [], queued = [], missing, model = null, thinking = null, last }, peer) {
		this.links.get(agent.id)?.peer.socket.destroy();
		this.db.tx(() => {
			this.db.update("agents", agent.id, { session_file: sessionFile, session_id: sessionId, started: 1, model, thinking });
			const seen = new Set(delivered), inside = new Set(queued);
			for (const row of this.db.all("SELECT id FROM outbox WHERE agent_id=? AND state='sent'", agent.id)) if (seen.has(row.id) || !inside.has(row.id)) this.db.update("outbox", row.id, { state: seen.has(row.id) ? "done" : "pending" });
			for (const row of this.db.all("SELECT id FROM outbox WHERE agent_id=? AND state='pending'", agent.id)) if (seen.has(row.id)) this.db.update("outbox", row.id, { state: "done" });
		});
		this.links.set(agent.id, { peer, pid, last, busy: !idle, waiting, activeAt: Date.now(), idleSince: idle && !waiting ? Date.now() : undefined, task: this.placed(this.task(agent.task_id)) ? agent.task_id : undefined });
		this.collectReports(agent);
		if (missing && idle) this.db.tx(() => this.missing(this.agent(agent.id)));
		peer.afterReply = () => {
			if (this.db.get("SELECT fresh FROM tasks WHERE id=?", agent.task_id)?.fresh === 2) peer.notify("compact", {});
			this.pump();
		};
		return { agentId: agent.id, task: this.taskIntro(agent), model: json(this.agent(agent.id).want, null) };
	}
	/** Whether the directory of a task is ready for its agent. */
	placed(task) { return !task.project || !!task.readonly || !!task.base_commit; }
	taskIntro(agent) {
		const task = this.task(agent.task_id), readonly = !!task.readonly, cwd = this.place(task), places = this.protectedPlaces();
		// Without a sandbox a read-only agent has no shell; it can still read and search.
		const sandbox = readonly && this.canSandbox ? sandboxArgs({ ...places, readOnly: [...places.readOnly, cwd], cwd, ...(task.dir ? { shown: cwd } : {}) }) : null;
		const branch = readonly ? null : { base: this.project(task.project)?.base ?? "", worktree: cwd, projects: places.readOnly };
		return { id: task.id, title: task.title, readonly, sandbox, branch };
	}
	/** An English name for a directory and a branch, unique among the bot's tasks. */
	shortName(from, id) {
		const plain = from.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || `task-${id}`;
		const taken = (name) => this.db.get("SELECT 1 FROM tasks WHERE id<>? AND (branch=? OR dir=?)", id, `bot/${name}`, join(this.home, "files", name));
		return taken(plain) ? `${plain}-${id}` : plain;
	}
	/** Every registered project with its branches, and the service's own files. */
	protectedPlaces() { return { readOnly: this.db.all("SELECT dir, store FROM projects").flatMap((row) => [row.dir, row.store]), hidden: [this.home] }; }
	async fromAgent(agent, method, params) {
		const link = this.links.get(agent.id);
		link.activeAt = Date.now();
		if (method === "activity") {
			if (params.model && params.model !== agent.model || params.thinking && params.thinking !== agent.thinking) {
				this.db.update("agents", agent.id, { model: params.model ?? agent.model, thinking: params.thinking ?? agent.thinking });
				this.event("task", { taskId: agent.task_id });
			}
			if (Number.isFinite(params.context) && Math.round(params.context) !== agent.context) { this.db.update("agents", agent.id, { context: Math.round(params.context) }); this.doingChanged(); }
			if (params.busy !== undefined) {
				link.busy = params.busy;
				if (!params.busy) link.doing = undefined;
				if (params.last) link.last = params.last;
				this.doingChanged();
				// After Escape the user is at the terminal: leave the agent alone for longer.
				link.waiting = params.waiting === true;
				link.idleSince = params.busy || params.aborted || params.waiting ? undefined : Date.now();
			}
			if (params.busy === false) this.db.tx(() => {
				for (const id of params.lost ?? []) this.db.run("UPDATE outbox SET state='pending' WHERE id=? AND agent_id=? AND state='sent'", id, agent.id);
			});
			return;
		}
		if (method === "delivered") {
			const row = this.db.get("SELECT * FROM outbox WHERE id=? AND agent_id=?", params.id, agent.id);
			if (row?.state === "sent") this.db.update("outbox", row.id, { state: "done" });
			return;
		}
		if (method === "doing") {
			const doing = String(params.text ?? "").slice(0, 100);
			if (doing !== link.doing) { link.doing = doing; this.doingChanged(); }
			return;
		}
		if (method === "said") return void this.db.tx(() => this.log(agent.task_id, "agent", text(params.text, "text").slice(0, 4000), `agent-${agent.id}-${params.key}`));
		if (method === "plan") return void this.db.tx(() => this.plan(agent, params));
		if (method === "switched") return void this.db.tx(() => {
			// A newer choice may be on its way already.
			if (json(this.agent(agent.id).want, null)?.model === params.wanted.model && json(this.agent(agent.id).want, null)?.thinking === params.wanted.thinking) this.db.update("agents", agent.id, { want: null });
			if (params.ok) this.db.update("agents", agent.id, { model: params.wanted.model, thinking: params.thinking });
			this.log(agent.task_id, "event", params.ok ? `换成了 ${this.modelName(params.wanted.model)}` : `没换成 ${this.modelName(params.wanted.model)}，还用原来的模型`);
			this.event("task", { taskId: agent.task_id });
		});
		if (method === "compacted") return void this.db.tx(() => { this.setTask(agent.task_id, { fresh: 0 }); this.log(agent.task_id, "event", params.ok ? "整理过上下文" : "内容不多，不用整理"); });
		if (method === "report") return this.collectReports(agent);
		if (method === "missing") return this.db.tx(() => this.missing(agent));
		if (method === "error") return this.db.tx(() => this.modelError(agent, params.message));
		if (method === "confirm") return this.confirm(agent, params);
		throw new RpcError(-32601, `没有方法 ${method}`);
	}
	/** The steps the agent works by, and the one it is at. Each remembers when it began, so a helper finds its step. */
	plan(agent, { steps, at = 0, note = "" }) {
		const task = this.task(agent.task_id), old = JSON.parse(task.plan), now = Date.now();
		if (!isLive(task.status) || !steps && !old.length) return;
		// The plan is told once. What is behind the agent keeps its name, whatever it calls it later.
		const fixed = Math.min(task.plan_at, at), names = steps ? [...old.slice(0, fixed).map((step) => step.name), ...steps.slice(fixed).map((name) => oneLine(String(name)).slice(0, 12))].slice(0, 6) : old.map((step) => step.name);
		const place = Math.max(0, Math.min(at, names.length - 1)), list = names.map((name, index) => ({ name, began: old[index]?.began ?? (index <= place ? now : null) }));
		this.setTask(task.id, { plan: list, plan_at: place });
		const reached = Math.max(0, Math.min(at, names.length)), before = this.db.get("SELECT text FROM says WHERE task_id=? AND kind='plan' ORDER BY id DESC", task.id);
		const said = { steps: names, at: reached, note: oneLine(String(note)).slice(0, 80), how: !old.length ? "new" : names.join("\n") !== old.map((step) => step.name).join("\n") ? "changed" : "step" };
		if (said.how !== "step" || said.note || reached !== json(before?.text, {}).at) this.log(task.id, "plan", JSON.stringify(said));
	}

	/**
	 * Does what a bot tool asks. A key is done once: after a crash pi-durable may run the call again, and gets the first result.
	 * The call tells what the bot is at: `said` and `message` are the user's words in this turn, `tasks` the ones it was woken for.
	 */
	async tool({ name, args, key, spoke, tasks, said = "", message }) {
		const caller = { spoke, tasks, said, message }, mark = `tool:${key}`;
		const known = () => this.db.get("SELECT result FROM calls WHERE key=?", mark), store = (text) => { this.db.run("INSERT INTO calls(key, result, at) VALUES(?,?,?)", mark, JSON.stringify({ text }), Date.now()); return text; };
		if (name === "herdr_agents") return this.otherAgents();
		try {
			if (name === "project_add") return known() ? JSON.parse(known().result).text : store(await this.addByBot(caller, args));
			return this.db.tx(() => known() ? JSON.parse(known().result).text : store(TOOLS[name].call(this, args, caller)));
		} finally { this.pump(); }
	}
	/** The bot puts a directory on the list, or starts a new project, because the user said so in this turn. */
	async addByBot({ spoke }, { dir, name, create = false, aliases = [] }) {
		need(spoke, "只有用户说了才能加项目");
		need(dir || create && name, "写清楚目录；新建时至少写名字");
		need(!name || /^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(name), "项目名里不能有斜杠这类符号");
		const place = expand(dir ?? join(usualPlace(this.db.all("SELECT dir FROM projects").map((row) => row.dir)), name));
		need(create || existsSync(place), `没有目录 ${place}。要新建就把 create 设为 true`);
		if (create) await createProject(place);
		const title = name ?? basename(place), same = this.project(title);
		need(!same || same.dir === place, `已经有叫 ${title} 的项目：${same?.dir}。换个名字`);
		const project = await this.addProject({ name: title, dir: place, aliases, check: same?.check_by === "user" ? same.check_cmd : null, setup: same?.setup_cmd });
		return `${create ? "已新建" : "已加上"} ${project.name}：${project.dir}，合入 ${project.base}。`;
	}
	/** The user's agents in other Herdr sessions. Only looks. */
	async otherAgents() {
		const lines = (await this.herdr.others()).map(({ session, agent, status, cwd, title }) => `- ${session}：${agent}，${{ working: "在忙", blocked: "在等人", done: "做完了", idle: "闲着" }[status] ?? status}，${cwd}${title ? `，${title}` : ""}`);
		return lines.join("\n") || "没有别的 agent 开着。";
	}
	/** Reads the reports a partner left on disk. They survive a service that was down when the partner finished. */
	collectReports(agent) {
		const dir = this.attemptDir(agent);
		if (!existsSync(dir)) return;
		const found = readdirSync(dir).filter((name) => name.endsWith(".report.json")).map((name) => JSON.parse(readFileSync(join(dir, name), "utf8"))).sort((a, b) => a.reportedAt < b.reportedAt ? -1 : 1);
		this.db.tx(() => { for (const { attemptId, reportedAt, kind, ...payload } of found) if (!this.db.get("SELECT 1 FROM reports WHERE attempt_id=?", attemptId)) this.accept(agent, attemptId, kind, payload); });
	}
	/** Where an agent leaves its reports. It was told when it started, maybe in an earlier round of the task. */
	attemptDir(agent) {
		const places = this.chain(this.task(agent.task_id)).map((task) => join(this.home, "tasks", String(task.id), "attempts", String(agent.id)));
		return places.find((path) => existsSync(path)) ?? places[0];
	}
	accept(agent, attemptId, kind, payload) {
		const task = this.task(agent.task_id), current = isLive(task.status) && this.partner(task)?.id === agent.id;
		// Written before the agent read what the user added: it goes on, and reports again.
		const early = current && kind === "report" && this.unread(task);
		const id = this.db.insert("reports", { task_id: task.id, agent_id: agent.id, attempt_id: attemptId, kind, payload, state: !current || early || kind === "ask" ? "handled" : "checking", created_at: Date.now() });
		if (!current || early) return;
		this.db.run("UPDATE reports SET state='handled' WHERE task_id=? AND id<? AND state IN ('waiting','checking')", task.id, id);
		// The user may have answered in the terminal instead of on the card.
		for (const row of this.pending(task, "choice")) this.settleDecision(row, "你在终端里直接说了");
		if (kind === "report") return this.move(task.id, "report", { queued_at: null, notice: null, merge_requested: null });
		// The question goes to the user as it is. The bot is not in between, so it cannot mix up two of them.
		const options = (payload.options ?? []).map((item, index) => ({ id: `option-${index + 1}`, label: item.label ?? item, ...(item.detail ? { detail: item.detail } : {}) }));
		this.move(task.id, "ask_user", { notice: null, queued_at: null });
		this.decide(task, { question: payload.question, options, recommended: options.find((option) => option.label === payload.recommended)?.id, reason: payload.reason });
		this.fillSlots();
	}
	/** It stopped without a report, also after a reminder. */
	missing(agent) {
		const task = this.task(agent.task_id);
		if (task.status === "running" && this.partner(task)?.id === agent.id && !this.waitingReport(task) && !this.unread(task)) this.stuck(task, say.SILENT);
	}
	modelError(agent, message) {
		const task = this.task(agent.task_id);
		if (task.status !== "running" || this.partner(task)?.id !== agent.id) return;
		const last = this.db.get("SELECT id FROM outbox WHERE agent_id=? AND state<>'dropped' ORDER BY id DESC", agent.id);
		this.askAboutError(task, message, { outboxId: last.id, status: "running" });
	}
	askAboutError(task, message, source) {
		// The phone gets what to do about it; the provider's own words are for the log.
		console.error(`任务 #${task.id}，模型报错：${message}`);
		const words = say.modelTrouble(message);
		this.move(task.id, "ask_user", { notice: words });
		this.decide(task, {
			question: "模型现在用不了，停在这里了。怎么办？", reason: words,
			options: [{ id: "retry", label: "再试一次", detail: "从停下的地方接着做" }, { id: "stop", label: "停下", detail: "改动都留着" }],
			recommended: "retry", source: { type: "error", ...source },
		});
		this.fillSlots();
	}
	/**
	 * Brings queued messages into the bot's conversation and sees each through. The bot is at one thing at a time, so that
	 * two of them never meet in one answer; the user's words go before everything else that waits.
	 */
	async talk() {
		while (!this.stopped) {
			const open = this.db.all("SELECT * FROM messages WHERE state IN ('pending','sent') ORDER BY id").filter(({ id }) => !this.submissions.has(id)), silent = (row) => ["note", "answered"].includes(row.kind);
			const row = open.find(silent) ?? (this.submissions.size ? undefined : open.find(({ state }) => state === "sent") ?? open.find(({ kind }) => kind === "said") ?? open[0]);
			if (!row) return;
			if (row.kind === "said" && !row.about) this.db.update("messages", row.id, { about: row.about = this.aboutNow(row.project) });
			const said = row.kind === "said", submission = await this.bot.say(this.bot.main, { id: row.id, kind: row.kind, text: said ? `${row.text}\n${row.about}` : row.text, words: said ? row.text : row.kind === "answered" ? json(row.about).words : undefined, taskId: row.task_id, message: row.origin ?? undefined, quiet: !!row.report_id });
			if (this.db.get("SELECT state FROM messages WHERE id=?", row.id)?.state === "dropped") { await this.bot.withdraw(submission.id); continue; }
			this.db.update("messages", row.id, { state: silent(row) ? "done" : "sent" });
			if (silent(row)) continue;
			this.submissions.set(row.id, submission.id);
			this.bot.answered(submission).then((error) => {
				if (this.stopped) return;
				if (error) console.error(`Bot 的模型报错：${error}`);
				this.db.tx(() => {
					if (this.db.get("SELECT state FROM messages WHERE id=?", row.id)?.state === "sent") { this.db.update("messages", row.id, { state: "done" }); this.settled(row, error); }
				});
			}).catch((error) => { if (!this.stopped) console.error(error); }).finally(() => {
				// Whatever happened, the next message must not wait for this one.
				this.submissions.delete(row.id);
				if (this.stopped) return;
				this.chatChanged();
				this.pump();
			});
		}
	}
	/** What the user's next words can be about: everything live, and the last things that ended. */
	aboutNow(project) {
		const newest = this.db.all("SELECT * FROM tasks WHERE NOT EXISTS(SELECT 1 FROM tasks AS later WHERE later.parent_id=tasks.id) ORDER BY id DESC");
		return say.aboutNow([...newest.filter((task) => isLive(task.status)), ...newest.filter((task) => !isLive(task.status)).slice(0, 12)].map((task) => this.taskView(task)), project);
	}
	/** The bot is through with a message about a task. A report in it must have led to a tool call: ask again, then ask the user. */
	settled(row, error) {
		const task = row.task_id && row.kind === "wake" ? this.task(row.task_id) : undefined;
		if (!task) return;
		if (error && isLive(task.status)) return this.askAboutError(task, error, { messageId: row.id, status: task.status });
		const report = row.report_id && this.db.get("SELECT * FROM reports WHERE id=? AND state='waiting'", row.report_id);
		if (report) this.chase(task, this.report(report));
	}
	/** The bot was told about a report and did nothing with it. */
	chase(task, report) {
		const dedupe = `nag-${report.id}`;
		if (!this.db.get("SELECT 1 FROM messages WHERE dedupe=?", dedupe)) {
			const first = this.db.get("SELECT text FROM messages WHERE report_id=? ORDER BY id", report.id);
			return this.tell("wake", say.nagWake(first.text), { taskId: task.id, reportId: report.id, dedupe });
		}
		this.move(task.id, "ask_user");
		this.decide(task, { question: "做完了，我拿不准算不算过关。你来定？", options: [{ id: "pass", label: "算通过" }, { id: "stop", label: "停下", detail: "改动都留着" }], reason: report.payload.summary, source: { type: "judge" } });
		this.db.update("reports", report.id, { state: "handled" });
		this.fillSlots();
	}
	/** Holds a push or delete until the user decides. The agent's tool call waits for the result. */
	confirm(agent, { command, cwd, danger: what, key }) {
		const task = this.task(agent.task_id);
		need(isLive(task.status) && this.partner(task)?.id === agent.id, "任务已经结束");
		// After a reconnect the agent repeats the call. The same call never asks, or runs, twice.
		const same = this.db.get("SELECT * FROM decisions WHERE task_id=? AND kind='confirm' AND json_extract(source,'$.key')=?", task.id, key);
		const result = same && JSON.parse(same.source).result;
		if (result) return { text: result };
		const id = same?.id ?? this.db.tx(() => {
			const decision = this.decide(task, {
				kind: "confirm", question: `它要${what}，允许吗？\n${command}`, options: [{ id: "allow", label: "允许这一次" }, { id: "deny", label: "不允许" }],
				reason: `只执行这一次。目录：${cwd}`, source: { command, cwd, key, status: task.status === "awaiting_user" ? "running" : task.status },
			});
			this.move(task.id, "ask_user");
			return decision;
		});
		return new Promise((resolve) => { this.holds.set(id, [...this.holds.get(id) ?? [], (message) => resolve({ text: message })]); });
	}

	// ---- side effects ----
	// ---- side effects ----
	pumpSoon(ms) { setTimeout(() => this.pump(), ms); }
	/** Starts whatever the ledger wants and the outside world does not have yet. Safe to call any time. */
	pump() {
		if (this.stopped) return;
		this.db.tx(() => { this.fillSlots(); this.trimTabs(); });
		for (const agent of this.db.all("SELECT * FROM agents WHERE state='open' OR pane_id IS NOT NULL")) {
			if (agent.state !== "open" || !this.links.has(agent.id) || this.newRound(agent)) void this.job(`agent-${agent.id}`, () => this.syncAgent(agent.id));
		}
		for (const [id] of this.links) this.deliver(id);
		if (this.bot && this.db.get("SELECT 1 FROM messages WHERE state IN ('pending','sent')")) void this.job("talk", () => this.talk(), { quiet: true });
		for (const row of this.db.all("SELECT id FROM reports WHERE state='checking'")) void this.job(`report-${row.id}`, () => this.verify(row.id));
		// One merge at a time per repository, whatever names or worktrees it is registered under. The oldest request goes first.
		for (const row of this.db.all("SELECT tasks.id, projects.store FROM tasks JOIN projects ON projects.name=tasks.project WHERE merge_requested IS NOT NULL AND status='awaiting_merge' ORDER BY merge_requested, tasks.id")) void this.job(`merge-${row.store}`, () => this.merge(row.id));
		for (const row of this.db.all("SELECT id FROM decisions WHERE json_extract(source,'$.execute')='wanted'")) void this.job(`execute-${row.id}`, () => this.execute(row.id));
	}
	/** Whether a connected agent has yet to hear that it is at the next round of its task. */
	newRound(agent) { return this.links.has(agent.id) && this.links.get(agent.id).task !== agent.task_id && this.task(agent.task_id).status === "running"; }
	/** `quiet`: what it does comes back here by itself, so another round right after it finds nothing new. */
	async job(key, work, { quiet = false } = {}) {
		if (this.jobs.has(key)) return;
		this.jobs.add(key);
		let again = true;
		try { await work(); } catch (error) {
			again = false;
			if (!this.stopped) console.error(`${key}: ${error?.stack ?? error}`);
		} finally { this.jobs.delete(key); }
		if (again && !quiet) this.pump();
	}
	/** While a question waits, everything else for that agent waits with it. */
	deliver(agentId) {
		const link = this.links.get(agentId), agent = this.agent(agentId);
		if (!agent || agent.state !== "open" || link.task !== agent.task_id || this.task(agent.task_id).status !== "running") return;
		for (const row of this.db.all("SELECT * FROM outbox WHERE agent_id=? AND state='pending' ORDER BY id", agentId)) {
			this.db.update("outbox", row.id, { state: "sent" });
			link.busy = true;
			link.activeAt = Date.now();
			link.peer.notify("deliver", { id: row.id, kind: "partner", text: row.text, taskId: row.task_id });
		}
	}
	/** One at a time per project: two tasks that start together must not both make its workspace, nor meet one that closes. */
	locked(name, work) {
		const turn = (this.locks.get(name) ?? Promise.resolve()).catch(() => {}).then(work);
		this.locks.set(name, turn);
		return turn;
	}
	closePane(agent, pane) { return this.locked(this.db.get("SELECT project FROM tasks WHERE id=?", agent.task_id)?.project || `agent-${agent.id}`, () => this.herdr.closePane(pane)); }
	/** Brings one agent's pane in line with the ledger: close it, wait for it, or start it with its own session. */
	async syncAgent(id) {
		let agent = this.agent(id);
		if (agent.state === "closed") {
			if (agent.pane_id) await this.closePane(agent, agent.pane_id);
			for (let i = 0; i < 50 && this.links.has(id); i++) await sleep(100);
			// Still connected, so the process is alive and the number is still its own.
			const { pid } = this.links.get(id) ?? {};
			if (Number.isInteger(pid) && pid > 1) try { process.kill(pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
			await this.locked(`worktree-${this.task(agent.task_id).store}`, async () => {
				const task = this.task(this.agent(id)?.task_id ?? agent.task_id), repo = this.project(task.project)?.dir;
				// The next round works in the same directory. Ignored repositories inside may hold work that exists nowhere else: Git would delete them without a word.
				if (task.status === "merged" && this.newest(task).id === task.id && repo && task.worktree && existsSync(task.worktree) && !nestedRepositories(task.worktree).length) await removeWorktree(repo, task.worktree);
			});
			this.db.update("agents", id, { pane_id: null, workspace_id: null });
			this.event("task", { taskId: agent.task_id });
			return;
		}
		if (agent.pane_id && !this.links.has(id)) {
			for (let i = 0; i < 40; i++) {
				if (this.links.has(id) || this.stopped) return;
				const snapshot = await this.herdr.snapshot();
				if (!snapshot.panes.some((pane) => pane.pane_id === agent.pane_id)) break;
				if (!snapshot.agents.some((item) => item.pane_id === agent.pane_id) && i >= 4) break;
				await sleep(500);
			}
			if (this.links.has(id) || this.stopped) return;
			// The user closed it, or the computer was off. Nothing waits for it, so it stays closed until somebody opens it.
			const { status } = this.task(this.agent(id).task_id);
			if (!isLive(status) || status === "awaiting_merge") return this.closeAgent(this.agent(id)); // the next round of this job cleans up
			await this.closePane(agent, agent.pane_id);
			this.db.update("agents", id, { pane_id: null, workspace_id: null });
		}
		agent = this.agent(id);
		if (agent.state !== "open" || this.links.has(id) && !this.newRound(agent)) return;
		const recent = (this.repairs.get(id) ?? []).filter((at) => at > Date.now() - 5 * MINUTE);
		if (recent.length >= 4) {
			if (this.task(agent.task_id).status === "running") {
				this.db.tx(() => { this.closeAgent(agent); this.stuck(this.task(agent.task_id), "终端总是自己退出，没法干活"); });
				return;
			}
			return void await sleep(30_000);
		}
		this.repairs.set(id, [...recent, Date.now()]);
		try {
			if (!this.links.has(id)) await this.openAgent(agent);
			else { await this.nextRound(agent); this.repairs.set(id, recent); } // nothing had to be restarted
		} catch (error) {
			if (!(error instanceof BranchGone)) throw error;
			const task = this.task(agent.task_id);
			this.db.tx(() => {
				this.closeAgent(agent);
				if (task.status === "running") this.stuck(task, error.message);
				else if (isLive(task.status)) this.setTask(task.id, { notice: error.message });
			});
		}
	}
	/** The same session in the same terminal goes on with the next round: its directory gets ready, then it learns its branch. */
	async nextRound(agent) {
		const task = this.task(agent.task_id);
		if (!this.placed(task)) await this.worktree(task, this.project(task.project));
		const link = this.links.get(agent.id);
		if (!link || this.stopped) return;
		link.peer.notify("ready", { agentId: agent.id, task: this.taskIntro(agent) });
		link.task = task.id;
	}
	async openAgent(agent) {
		const task = this.task(agent.task_id), project = this.project(task.project), kept = !!agent.session_file && existsSync(agent.session_file), resuming = !!agent.started && kept;
		const attempts = this.attemptDir(agent);
		mkdirSync(attempts, { recursive: true, mode: 0o700 });
		if (task.dir) mkdirSync(task.dir, { recursive: true });
		const cwd = task.dir ?? (task.readonly ? project.dir : await this.worktree(task, project)), label = task.title.slice(0, 40);
		// A session that goes on elsewhere is copied, so the old one stays as it was.
		const args = ["--approve", "-e", join(PACKAGE, "extensions", "task.ts"), ...(kept && !resuming ? ["--fork", agent.session_file] : []), "--session-id", agent.session_id, "--name", label];
		if (!resuming) {
			if (task.model) args.push("--model", task.model, ...(task.thinking ? ["--thinking", task.thinking] : []));
		}
		const env = { PI_BOT_TOKEN: agent.token, PI_BOT_AGENT_SOCK: join(this.home, "agents.sock"), PI_BOT_ATTEMPTS: attempts, ...(args.includes("--model") ? { PI_BOT_MODEL_GIVEN: "1" } : {}), ...NO_PUSH_ENV };
		const pane = await this.locked(project?.name ?? `agent-${agent.id}`, async () => {
			const workspaceId = project && await this.liveWorkspace(this.project(project.name)?.workspace_id);
			const made = await this.herdr.createPane({ workspaceId, workspace: project?.name, cwd, label, env });
			this.db.tx(() => {
				this.db.update("agents", agent.id, { pane_id: made.paneId, workspace_id: made.workspaceId });
				if (project && !workspaceId) this.db.run("UPDATE projects SET workspace_id=? WHERE name=?", made.workspaceId, project.name);
			});
			return made;
		});
		// Herdr returns once Pi is idle, but an agent is at work as soon as it connects.
		let failure;
		this.herdr.startPi(`partner-${agent.id}-${Date.now().toString(36)}`, pane.paneId, args).catch((error) => { failure = error; });
		for (let i = 0; i < 700 && !this.links.has(agent.id) && !this.stopped; i++) { if (failure) throw failure; await sleep(100); }
		if (this.stopped) return;
		if (!this.links.has(agent.id)) throw new Error(`${label} 的 pi 启动后没有连上 bot 服务`);
		if (resuming && this.interrupted(agent, task)) this.db.tx(() => this.send(agent, say.resumeText(task), task.id));
		this.event("task", { taskId: task.id });
	}
	/** True when a restarted agent sits idle in the middle of its work and nothing else is on its way to it. */
	/** True when a restarted partner sits idle in the middle of its work and nothing else is on its way to it. */
	interrupted(agent, task) {
		return this.task(task.id).status === "running" && !this.links.get(agent.id).busy && !this.links.get(agent.id).waiting && !this.waitingReport(task)
			&& !this.db.get("SELECT 1 FROM outbox WHERE agent_id=? AND state IN ('pending','sent')", agent.id);
	}
	async liveWorkspace(id) { return id && (await this.herdr.snapshot()).workspaces.some((workspace) => workspace.workspace_id === id) ? id : undefined; }
	/** The task's own checkout: 项目/.worktrees/<name>, on branch bot/<name>. Every round of a task works in the same one. */
	worktree(task, project) { return this.locked(`worktree-${project.store}`, () => this.checkout(this.task(task.id), project)); }
	async checkout(task, project) {
		const there = () => existsSync(join(path, ".git")), known = (name) => branchExists(project.dir, name);
		let { branch, worktree: path, base_commit: base } = task;
		if (path && base && there()) return path;
		if (base && !(await known(branch))) {
			// A lost branch is not replaced: an empty one would look like finished work. Only a round that has not begun starts over.
			if (!task.parent_id || this.db.get("SELECT 1 FROM outbox WHERE task_id=? AND state='done'", task.id)) throw new BranchGone(branch);
			base = null;
		}
		if (!base) {
			const name = branch.slice("bot/".length), fixed = path;
			const mine = async () => !!fixed && there() && await git(path, "branch", "--show-current") === branch;
			for (let i = 2; ; i++) {
				path = fixed ?? join(project.dir, ".worktrees", branch.slice("bot/".length));
				if (await mine() || (fixed || !existsSync(path)) && !(await known(branch))) break;
				branch = `bot/${name}-${i}`;
			}
			// Known before Git makes it, so that a crash in between does not start a second one.
			this.setTask(task.id, { worktree: path, branch, base_commit: null });
		}
		// Git keeps this list for one computer. Nothing is committed for it.
		if (path.startsWith(join(project.dir, ".worktrees") + sep) && !(await ignored(project.dir, ".worktrees/x"))) {
			mkdirSync(join(project.store, "info"), { recursive: true });
			appendFileSync(join(project.store, "info", "exclude"), "\n/.worktrees/\n");
		}
		if (!there()) await addWorktree(project.dir, path, branch, base ?? await head(project.dir, project.base));
		else if (await git(path, "branch", "--show-current") !== branch) await newBranch(path, branch, project.base);
		if (!base) this.setTask(task.id, { base_commit: await git(path, "merge-base", "HEAD", project.base) });
		return path;
	}
	/** Checks a report against the worktree before the bot sees it. */
	async verify(id) {
		const report = this.report(this.db.get("SELECT * FROM reports WHERE id=?", id));
		if (report.state !== "checking") return;
		const task = this.task(report.task_id), project = this.project(task.project), evidence = {}, notes = [];
		let problem;
		const files = (report.payload.files ?? []).map((path) => path.startsWith("~/") ? expand(path) : resolve(this.place(task), path));
		evidence.files = files.filter((path) => existsSync(path) && statSync(path).isFile());
		if (report.payload.status === "done") {
			if (evidence.files.length < files.length) problem = [`汇报里的文件不存在：${files.filter((path) => !evidence.files.includes(path)).join("、")}`];
			else if (project && !task.readonly) problem = await this.inspect(task, project, report, evidence, notes);
		}
		if (this.stopped) return;
		if (task.worktree) evidence.diff = await numstat(task.worktree, task.base_commit, "HEAD");
		if (this.stopped) return;
		this.db.tx(() => {
			if (this.db.get("SELECT state FROM reports WHERE id=?", id).state !== "checking") return;
			if (evidence.diff) this.db.update("tasks", task.id, { diff: evidence.diff });
			this.db.update("reports", id, { evidence });
			if (problem) return this.autoReturn(this.task(task.id), ...problem);
			this.db.update("reports", id, { state: "waiting" });
			this.db.update("tasks", task.id, { auto_returns: 0 });
			this.event("task", { taskId: task.id });
			this.tell("wake", say.reportWake({ ...task, wishes: this.wishes(task), place: this.place(task) }, { id, payload: { ...report.payload, files: evidence.files } }, { decisions: this.decided(task), evidence: notes.length ? `bot 服务核对：${notes.join("；")}` : undefined }), { taskId: task.id, reportId: id });
		});
	}
	async inspect(task, project, report, evidence, notes) {
		const from = task.base_commit, dirty = await trackedChanges(task.worktree);
		if (dirty) return ["没有提交，工作区还有改动。", dirty.slice(0, 1000)];
		const nested = await nestedWork(task.worktree, task.created_at), loose = nested.filter((repo) => repo.dirty);
		if (loose.length) return [`里面的仓库还有没提交的改动：${loose.map((repo) => repo.path).join("、")}`];
		if (nested.length) {
			evidence.repos = nested;
			notes.push(`改动在里面的仓库：${nested.map((repo) => `${repo.path}（${repo.branch || "没有分支"}，${repo.commits} 个提交，${repo.pushed ? "已推送" : "没有推送"}）`).join("；")}。服务没有替这些仓库跑检查，看它写的验证够不够`);
		}
		const only = nested.length > 0 && await head(task.worktree) === from;
		if (!nested.length && await head(task.worktree) === from) return ["没有提交。这个分支上还没有新的提交。"];
		const branch = await git(task.worktree, "branch", "--show-current");
		if (branch !== task.branch) return [`没有提交到任务分支。现在在 ${branch || "游离的提交"} 上，应该在 ${task.branch} 上。`];
		const failed = !only && await this.runCheck(task, project, report, evidence, notes);
		if (failed) return failed;
		const commits = (await git(task.worktree, "log", "--format=%ct", `${from}..HEAD`)).split("\n").map((value) => Number(value) * 1000);
		const review = findReview(task.worktree, Math.max(task.round_at, commits.at(0)));
		if (!review && task.review) return ["没有审查。用 herdr_subagents 叫 reviewer 审一遍，审完再汇报。"];
		evidence.review = review;
		if (review) notes.push(`审查跑过了${review.summary ? `（${review.summary}）` : ""}`);
		const extra = await untracked(task.worktree);
		if (extra.length) notes.push(`有 ${extra.length} 个没加进 Git 的文件：${extra.slice(0, 5).join("、")}`);
	}
	/** Runs the project's check, or tries the one this report brings. Returns why the report goes back. */
	async runCheck(task, project, report, evidence, notes) {
		const log = `check-${report.id}.log`, offered = report.payload.check?.command?.trim();
		const why = (command, result) => [`检查没过：${command}${result.timedOut ? " 超时" : ` 退出码 ${result.code}`}`, `${result.stdout}\n${result.stderr}`.trim().slice(-3000)];
		if (offered && offered !== (task.check_cmd ?? project.check_cmd)) {
			if (project.check_by === "user") return ["检查命令是用户定的，不能换。觉得它不对，就用 task_ask 说明。"];
			const problem = noRealCheck(offered) ?? leavesTaskBranch(offered, { base: project.base, worktree: join(this.home, "merging", `check-${task.id}`), projects: this.protectedPlaces().readOnly });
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
					if (last.tip === tip && await isAncestor(project.dir, last.checked, project.base)) return this.merged(id, project, tip, last.checked, request);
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
				if (outcome === "merged") return this.merged(id, project, tip, checked, request);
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
	async merged(id, project, tip, commit, request) {
		const { worktree } = this.task(id), inside = this.innerWork(this.task(id)), remote = await this.remoteOf(project);
		// Uncommitted work is not part of the merge. Say so; the directory stays because Git does not remove it.
		const left = existsSync(join(worktree, ".git")) ? await uncommitted(worktree).catch(() => "") : "";
		const count = remote && Number(await git(project.dir, "rev-list", "--count", commit, "--not", `--remotes=${remote}`).catch(() => 0));
		if (this.stopped) return;
		this.db.tx(() => {
			this.move(id, "merge", { merge_requested: null, merged_commit: tip, notice: left ? `任务目录里还有没提交的内容，没有合入，保留在 ${worktree}\n${left.split("\n").slice(0, 5).join("\n")}` : inside });
			this.db.run("UPDATE reports SET outcome='merged' WHERE task_id=? AND shown_at IS NOT NULL AND outcome IS NULL", id);
			// From here on every task of this project is checked with what this one brought, unless the user chose otherwise.
			const { check_cmd: command, merging } = this.task(id);
			if (command) this.db.run("UPDATE projects SET check_cmd=?, check_by='bot', check_since=? WHERE name=? AND check_by IS NOT 'user'", command, json(merging, {}).checked ?? tip, project.name);
			this.finish(this.task(id), `已合入 ${project.base}`);
			this.carryOver(this.task(id), request);
			if (remote) this.askPush(this.task(id), { remote, commit, count, base: project.base, dir: project.dir, store: project.store });
		});
	}
	/** Words that came while Git already moved main are not in the merge: the task goes on with them. */
	carryOver(task, since) {
		for (const row of this.db.all("SELECT * FROM outbox WHERE task_id=? AND words IS NOT NULL AND state<>'dropped' AND created_at>=? ORDER BY id", task.id, since)) {
			const route = this.db.get("SELECT * FROM routes WHERE outbox_id=?", row.id);
			this.db.update("outbox", row.id, { state: "dropped" });
			this.db.run("DELETE FROM routes WHERE outbox_id=?", row.id);
			this.db.run("DELETE FROM says WHERE id=(SELECT MAX(id) FROM says WHERE task_id=? AND kind='user' AND text=?)", task.id, row.words);
			this.wish(task, row.words, { message: route?.message });
		}
	}
	/** Where the base branch is pushed to: what Git is set up for, or the only remote there is. */
	async remoteOf(project) {
		const all = (await git(project.dir, "remote")).split("\n").filter(Boolean), set = await git(project.dir, "config", `branch.${project.base}.remote`).catch(() => "");
		return all.includes(set) ? set : all.includes("origin") ? "origin" : all.length === 1 ? all[0] : undefined;
	}
	/** A push is a decision of its own, about one commit. A later merge of the same repository brings the earlier one along. */
	askPush(task, { problem, count, ...source }) {
		for (const row of this.db.all("SELECT * FROM decisions WHERE kind='push' AND status='pending' AND json_extract(source,'$.store')=?", source.store)) this.settleDecision(row, "和后来的一起推");
		this.decide(task, {
			kind: "push", question: "推送到远端吗？", options: [{ id: "allow", label: "推送" }, { id: "deny", label: "先不推" }], source,
			reason: problem ?? `已在你电脑的 ${source.base} 上，远端还没有。${count > 1 ? `会推送 ${count} 个提交。` : ""}`,
		});
	}
	/** Runs a confirmed command or push once. It is marked first: after a crash a command is reported, never repeated. */
	async execute(id) {
		const row = this.db.get("SELECT * FROM decisions WHERE id=?", id), source = JSON.parse(row.source);
		if (source.execute !== "wanted") return;
		if (row.kind === "push") return this.push(row, source);
		if (!isLive(this.task(row.task_id).status)) return void this.db.tx(() => this.confirmDone(this.task(row.task_id), row, { ...source, execute: "denied" }, `任务已停下，没有执行：${source.command}`));
		this.db.update("decisions", id, { source: { ...source, execute: "started" } });
		const result = await run("bash", ["-c", source.command], { cwd: source.cwd, env: this.cleanEnv(), timeoutMs: COMMAND_TIMEOUT });
		if (this.stopped) return;
		const output = `${result.stdout}\n${result.stderr}`.trim().slice(-3000);
		this.db.tx(() => {
			this.db.update("decisions", id, { source: { ...source, execute: "done", code: result.code } });
			this.confirmDone(this.task(row.task_id), row, source, `用户允许了，bot 服务已执行一次，不要再执行：${source.command}\n退出码 ${result.code}${output ? `\n${output}` : ""}`);
		});
	}
	/** Pushes exactly the commit the card was about. */
	async push(row, source) {
		this.db.update("decisions", row.id, { source: { ...source, execute: "started" } });
		const result = await run("git", ["-C", source.dir, "push", source.remote, `${source.commit}:refs/heads/${source.base}`], { env: this.cleanEnv(), timeoutMs: COMMAND_TIMEOUT });
		if (this.stopped) return;
		this.db.tx(() => {
			const task = this.task(row.task_id), failed = result.code !== 0;
			this.db.update("decisions", row.id, { source: { ...source, execute: failed ? "failed" : "done" } });
			this.event("task", { taskId: task.id });
			if (!failed) return this.tell("note", `${say.taskName(task)}已推送。`, { taskId: task.id });
			console.error(`推送失败：${result.stderr}`);
			this.askPush(task, { ...source, execute: undefined, problem: `刚才没推上去：${/rejected|non-fast-forward|fetch first/.test(result.stderr) ? "远端有你电脑上没有的提交，先同步再推" : result.timedOut ? "超时了" : oneLine(result.stderr).slice(-200)}` });
		});
	}
	/** Sums the conversation up while nobody talks, once per silence. */
	async restTalk(now = Date.now()) {
		if (this.bot.state().busy || this.db.get("SELECT 1 FROM messages WHERE state IN ('pending','sent')")) return;
		const { tokens, at, rest } = await this.bot.usage();
		// Summing up leaves the last message as it is, so its time tells one silence from the next.
		if (!rest.minutes || !at || at === this.rested || now - at < rest.minutes * MINUTE) return;
		this.rested = at;
		if (tokens >= rest.tokens && await this.bot.compact()) this.chatChanged();
	}
	async watchPartners() {
		// A report nobody works on: the last version of the service was at it.
		for (const row of this.db.all("SELECT * FROM reports WHERE state='waiting' AND NOT EXISTS(SELECT 1 FROM messages WHERE report_id=reports.id AND state IN ('pending','sent'))")) {
			this.db.tx(() => this.chase(this.task(row.task_id), this.report(row)));
		}
		const waiting = this.db.all("SELECT * FROM tasks WHERE status='running'").map((task) => ({ task, agent: this.partner(task) })).filter(({ agent }) => this.links.has(agent.id));
		if (!waiting.length) return this.pump();
		const { agents } = await this.herdr.snapshot();
		for (const { task, agent } of waiting) {
			const link = this.links.get(agent.id), now = Date.now();
			if (!link || this.waitingReport(task) || this.task(task.id).status !== "running") continue;
			const blocked = agents.find((item) => item.pane_id === agent.pane_id)?.agent_status === "blocked";
			link.blockedSince = blocked ? link.blockedSince ?? now : undefined;
			const why = link.blockedSince && now - link.blockedSince > IDLE_LIMIT ? "终端在等人操作，进去看看"
				: link.idleSince && now - Math.max(link.idleSince, link.activeAt) > IDLE_LIMIT ? say.SILENT
					: now - link.activeAt > SILENT_LIMIT ? `${SILENT_LIMIT / MINUTE} 分钟没有动静` : undefined;
			if (why) this.db.tx(() => this.stuck(this.task(task.id), why));
		}
		this.pump();
	}

	// ---- schedules ----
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
		const cwd = schedule.project ? this.project(schedule.project)?.dir : this.persona.dir;
		if (!cwd) return void this.db.tx(() => {
			this.db.update("schedules", id, { enabled: false, last: { at: now, time: clockText(now), summary: `项目 ${schedule.project} 已经移除，定时自动关闭`, wokeBot: false, failed: true } });
			this.event("schedule", { scheduleId: id });
		});
		const result = this.canSandbox ? await runCheckScript(schedule.script, { ...this.protectedPlaces(), cwd, env: this.cleanEnv(NO_PUSH_ENV), timeoutMs: COMMAND_TIMEOUT }) : { code: 1, stdout: "", stderr: NEEDS_SANDBOX };
		if (this.stopped) return;
		const output = result.stdout.trim().slice(-6000), before = json(schedule.last, null);
		const ended = result.code === 10, failed = !ended && result.code !== 0;
		const wokeBot = failed ? !before?.failed : !ended && !!output;
		const summary = ended ? "条件已满足，以后不用再跑" : failed ? `脚本失败，退出码 ${result.code}` : output ? "有变化，告诉 Bot 了" : "没有变化";
		this.db.tx(() => {
			if (!this.db.get("SELECT 1 FROM schedules WHERE id=?", id)) return;
			this.db.update("schedules", id, { last: { at: now, time: clockText(now), summary, wokeBot, failed }, ...(ended ? { enabled: false } : {}) });
			if (wokeBot) this.tell("wake", say.scheduleWake(schedule, failed ? `${output}\n${result.stderr.trim().slice(-2000)}`.trim() : output, failed));
			this.event("schedule", { scheduleId: id });
		});
	}
	scheduleView(row) { return { id: row.id, title: row.title, when: row.when_text, enabled: !!row.enabled, nextRunAt: row.next_run_at, nextTime: clockText(row.next_run_at), last: json(row.last, null), project: row.project, prompt: row.prompt }; }
	projectView(row) {
		return { name: row.name, dir: row.dir, aliases: JSON.parse(row.aliases), check: row.check_cmd, setup: row.setup_cmd, checkBy: row.check_by, base: row.base, tasks: this.db.get("SELECT COUNT(*) AS n FROM tasks WHERE project=? AND parent_id IS NULL", row.name).n };
	}
}

const clockText = (at) => { const date = new Date(at); return `${date.getMonth() + 1}月${date.getDate()}日 ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`; };
const eventView = (row) => ({ ...json(row.data, {}), seq: row.seq, type: row.type, at: row.at, ...(row.task_id ? { taskId: row.task_id } : {}), ...(row.decision_id ? { decisionId: row.decision_id } : {}) });
/** The rules of a project as its AGENTS.md has them: the list items. */
function rulesOf(dir) {
	const file = join(dir, "AGENTS.md");
	return !existsSync(file) ? [] : readFileSync(file, "utf8").split("\n").flatMap((line) => /^(?:[-*]|\d+\.)\s+(.+)/.exec(line)?.[1] ?? []).map((line) => line.replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim());
}

// `this` is the service. A `key` makes a request that is sent again harmless.
const PHONE = {
	"bot.main"() { return { ready: !!this.bot, protocol: PROTOCOL, herdrSession: this.herdr.session }; },
	/** Everything the phone's pages need in one round trip. */
	"bot.overview"() {
		const superseded = new Set(this.db.all("SELECT DISTINCT parent_id AS id FROM tasks WHERE parent_id IS NOT NULL").map(({ id }) => id));
		const tasks = this.db.all("SELECT * FROM tasks ORDER BY id DESC").filter((row) => !superseded.has(row.id)).filter((row, index) => index < RECENT.tasks || isLive(row.status)).map((row) => this.taskView(row));
		const decisions = this.db.all("SELECT * FROM decisions WHERE status='pending' UNION SELECT * FROM (SELECT * FROM decisions ORDER BY id DESC LIMIT ?) ORDER BY id", RECENT.decisions).map((row) => this.decisionView(row));
		const cards = this.cards(), waiting = this.waiting(cards, decisions), { busy, last } = this.bot.state(), sum = summary(tasks.filter((task) => task.view.live).map((task) => task.view));
		return {
			protocol: PROTOCOL, version: VERSION, now: Date.now(), ready: true, tasks, decisions, cards, waiting, line: sum.line, mood: busy || this.db.get("SELECT 1 FROM messages WHERE kind='said' AND state='pending'") ? "think" : waiting.length ? "ask" : sum.mood, busy, answering: this.answering(), last: last ?? null, model: { model: this.config.bot.model, modelName: this.modelName(this.config.bot.model), thinking: this.config.bot.thinking },
			schedules: this.db.all("SELECT * FROM schedules ORDER BY id").map((row) => this.scheduleView(row)), projects: this.db.all("SELECT * FROM projects ORDER BY name").map((row) => this.projectView(row)),
			herdrSession: this.herdr.session, seq: this.lastSeq(), chat: this.chatRevision,
		};
	},
	"chat.list"(params) { return this.chat(params); },
	/** Says something to the bot. Words that are exactly one choice of exactly one card answer that card. */
	"chat.send"({ text: words, key, project = null }) {
		const body = text(words, "text"), dedupe = `said-${text(key, "key")}`;
		if (this.db.get("SELECT 1 FROM messages WHERE dedupe=?", dedupe)) return { ok: true };
		if (project) need(this.project(project), `没有项目 ${project}`);
		const fits = YES.test(body) ? [] : this.db.all("SELECT * FROM decisions WHERE status='pending' AND kind='choice' AND json_extract(source,'$.type') IS NULL").flatMap((row) => json(row.options, []).filter((option) => option.label === body).map((option) => ({ row, option })));
		this.db.tx(() => {
			if (fits.length !== 1) return this.tell("said", body, { dedupe, project });
			const [{ row, option }] = fits, id = this.tell("answered", `用户在聊天里选了“${body}”，回答的是：${row.question}。已经转达，不用处理。`, { dedupe, taskId: row.task_id });
			this.db.update("messages", id, { about: { words: body } });
			this.answer({ id: row.id, option: option.id });
		});
		this.chatChanged();
		return { ok: true };
	},
	/** Cuts the bot's answer short. The agents go on. */
	async "chat.stop"() { if (this.answering()) await this.bot.abort(); return { ok: true }; },
	/** Answers the user's words again that the model failed on. */
	"chat.retry"({ id }) { void this.bot.retry(id).then((error) => { if (error) console.error(`Bot 的模型报错：${error}`); this.chatChanged(); }).catch((error) => { if (!this.stopped) console.error(error); }); return { ok: true }; },
	/** The user says a message belongs to another task. Without `task` it is a new one. */
	"chat.move"({ key, ...params }) { this.once("chat.move", key, () => this.moveWords(params)); return { ok: true }; },
	async "bot.context"() { return this.bot.usage(); },
	/** A new conversation for the bot. Tasks, projects, what it remembers and what people can read stay. */
	async "bot.new"() {
		need(!this.bot.state().busy && !this.db.get("SELECT 1 FROM messages WHERE state IN ('pending','sent')"), "正在说话，等它说完再开");
		const done = await this.bot.startOver();
		this.chatChanged();
		return { done, ...await this.bot.usage() };
	},
	/** What can be chosen, and what is: for the bot, for new tasks (null follows Pi), and what Pi starts with. */
	async "model.list"() {
		const pi = this.pi.defaultModel(this.persona.dir);
		return { models: await usableModels(this.pi), bot: { model: this.config.bot.model, thinking: this.config.bot.thinking }, tasks: this.choices.tasks, pi: pi ? { model: pi, modelName: this.modelName(pi), thinking: this.pi.defaultThinking(this.persona.dir) } : null };
	},
	/** `of`: `bot` from its next answer on, `tasks` for new ones, or the number of one task. */
	async "model.set"({ of, model, thinking }) {
		if (of === "tasks" && model === null) { this.choices.save({ tasks: null }); return { ok: true }; }
		const choice = (await usableModels(this.pi)).find((item) => item.model === model);
		if (!choice || !choice.levels.includes(thinking)) throw new RpcError(-32602, "没有这个模型，或者它没有这一档");
		if (of === "bot") {
			need(!choice.own, `${choice.name} 不能当 Bot，它用不了派活的工具`);
			await this.bot.setModel({ model, thinking });
			this.choices.save({ bot: { model, thinking } });
			this.config = { ...this.config, bot: { ...this.config.bot, model, thinking } };
			this.chatChanged();
		} else if (of === "tasks") this.choices.save({ tasks: { model, thinking } });
		else this.db.tx(() => {
			const task = this.newest(this.task(of)), partner = this.partner(task);
			this.setTask(task.id, { model, thinking });
			if (partner.started) { this.db.update("agents", partner.id, { want: { model, thinking } }); this.askModel(this.agent(partner.id)); }
		});
		return { ok: true };
	},
	/** When it is summed up by itself: `auto` and `rest` in tokens, `minutes` of silence. */
	async "bot.limits"({ auto, rest, minutes }) {
		let limits;
		try { limits = this.bot.setLimits({ auto, rest, minutes }); } catch (error) { throw new RpcError(-32602, error.message); }
		writeFileSync(`${this.limitsFile}.new`, JSON.stringify(limits), { mode: 0o600 });
		renameSync(`${this.limitsFile}.new`, this.limitsFile);
		this.rested = undefined;
		return this.bot.usage();
	},
	async "bot.compact"() {
		need(!this.bot.state().busy, "正在说话，等它说完再整理");
		const before = (await this.bot.usage()).percent, done = await this.bot.compact(), after = await this.bot.usage();
		this.chatChanged();
		return { done, before, ...after };
	},
	"memory.undo"({ id }) {
		const row = need(this.db.get("SELECT * FROM decisions WHERE id=? AND kind='memory'", Number(id)), "找不到这条");
		if (row.status === "undone") return { ok: true };
		this.db.tx(() => { this.forget(row.question, JSON.parse(row.source).project); this.db.update("decisions", row.id, { status: "undone" }); });
		return { ok: true };
	},
	"memory.forget"({ text: line, project }) { this.forget(text(line, "text"), project); return { ok: true }; },
	async "project.add"(params) { return { project: await this.addProject(params) }; },
	"project.list"() { return { projects: this.db.all("SELECT * FROM projects ORDER BY name").map((row) => this.projectView(row)) }; },
	"project.get"({ name }) { const row = need(this.project(name), `没有项目 ${name}`); return { ...this.projectView(row), memory: JSON.parse(row.memory), rules: rulesOf(row.dir) }; },
	"project.remove"({ name }) {
		need(this.project(name), `没有项目 ${name}`);
		need(!this.db.all("SELECT status FROM tasks WHERE project=?", name).some((task) => isLive(task.status)), "这个项目还有没结束的任务");
		this.db.run("DELETE FROM projects WHERE name=?", name);
		this.event("project");
		return { ok: true };
	},
	"task.list"() { return { tasks: this.db.all("SELECT * FROM tasks ORDER BY id").map((row) => this.taskView(row)) }; },
	async "task.get"({ id }) {
		const task = this.task(id);
		if (isLive(task.status) && task.base_commit && existsSync(task.worktree)) this.db.update("tasks", task.id, { diff: await numstat(task.worktree, task.base_commit, "HEAD") });
		return { task: this.taskView(this.task(id)) };
	},
	/** From the page of a task: straight to its agent. A finished one goes on as a new version, whose number comes back. */
	"task.message"({ id, text: words, key }) {
		const task = this.task(id), body = text(words, "text");
		this.once("task.message", key, () => this.wish(task, body));
		return { task: this.newest(task).id };
	},
	"task.merge"({ id, report, key }) { this.once("task.merge", key, () => { this.sameReport(id, report); this.requestMerge(id); }); return { ok: true }; },
	"task.sendBack"({ id, reason, report, key }) {
		this.once("task.sendBack", key, () => {
			this.sameReport(id, report);
			const task = this.task(id), words = text(reason, "reason");
			need(["awaiting_merge", "unconfirmed"].includes(task.status), `「${task.title}」现在是“${stateName(task.status)}”，不能退回`);
			this.sendBack(task, words, words);
			this.log(task.id, "user", words);
		});
		return { ok: true };
	},
	/** `ids` are the tasks the user saw when confirming, so one that came later goes on. */
	"task.stop"({ id, ids, all, key }) { this.once("task.stop", key, () => { for (const task of all ? this.live() : (ids ?? [id]).map((item) => this.task(item))) this.stopTask(task); }); return { ok: true }; },
	/** Its session: `compact` sums it up, `new` starts another one with what is known so far. Both also work ahead for a finished task. */
	"task.session"({ id, action, key }) {
		if (!["compact", "new"].includes(action)) throw new RpcError(-32602, "action 要是 compact 或 new");
		this.once("task.session", key, () => {
			const task = this.newest(this.task(id)), old = this.partner(task);
			if (action === "compact" || !isLive(task.status) || !old.started) {
				this.setTask(task.id, { fresh: action === "new" ? 1 : 2 });
				if (action === "compact") this.links.get(old.id)?.peer.notify("compact", {});
				return;
			}
			// What the old session has not confirmed goes to the new one, and is not in the summary: it gets there once.
			const waits = this.db.all("SELECT * FROM outbox WHERE agent_id=? AND state IN ('pending','sent') ORDER BY id", old.id), open = new Set(waits.map((row) => row.id));
			const wishes = this.db.all("SELECT words FROM outbox WHERE task_id=? AND words IS NOT NULL AND state='done' ORDER BY id", task.id).map((row) => row.words);
			this.closeAgent(old);
			const partner = this.agent(this.newPartner(task.id)), project = this.project(task.project);
			this.log(task.id, "event", "新会话，带上了之前的摘要");
			const first = this.send(partner, say.dispatchText(task, { before: [say.story({ task, decisions: this.decided(task, open), report: this.lastReport(task)?.payload }), wishes.length && `用户补充过：${wishes.join("；")}`, "做到一半换了新会话。先看目录里已经做了什么，不要重做。"].filter(Boolean).join("\n"), preferences: this.persona.memory(), memory: json(project?.memory, []) }), task.id);
			for (const row of waits) {
				this.db.update("outbox", row.id, { state: "dropped" });
				const now = row.text.startsWith(`任务 #${task.id}：`) ? first : this.send(partner, row.text, task.id, row.words, { must: row.kind === "must" });
				this.db.run("UPDATE routes SET outbox_id=? WHERE outbox_id=?", now, row.id);
				for (const item of this.db.all("SELECT id, source FROM decisions WHERE json_extract(source,'$.outbox')=?", row.id)) this.db.update("decisions", item.id, { source: { ...JSON.parse(item.source), outbox: now } });
			}
			if (["running", "queued"].includes(task.status)) this.move(task.id, "assign", { queued_at: Date.now() });
			this.event("task", { taskId: task.id });
			this.fillSlots();
		});
		return { ok: true };
	},
	/** Closes the terminal of a finished task and removes the task and its earlier versions from the ledger. Work that is not merged stays on disk. */
	async "task.delete"({ id }) {
		const task = this.newest(this.task(id)), over = () => need(!isLive(this.newest(task).status), "任务还没结束，先停下再删");
		over();
		const agents = () => this.chain(task).flatMap((item) => this.db.all("SELECT * FROM agents WHERE task_id=?", item.id));
		this.db.tx(() => { for (const agent of agents()) this.closeAgent(agent); });
		for (let i = 0; i < 150 && agents().some((agent) => agent.pane_id); i++) { this.pump(); await sleep(100); }
		need(!agents().some((agent) => agent.pane_id), "它的终端还没关掉，请再试一次");
		this.db.tx(() => {
			over();
			for (const { id: old } of this.chain(this.newest(task))) {
				for (const table of ["reports", "decisions", "outbox", "agents", "events", "says", "routes"]) this.db.run(`DELETE FROM ${table} WHERE task_id=?`, old);
				this.db.run("UPDATE messages SET task_id=NULL, report_id=NULL, state=CASE WHEN state IN ('pending','sent') THEN 'dropped' ELSE state END WHERE task_id=?", old);
				this.db.run("DELETE FROM tasks WHERE id=?", old);
			}
			this.event("task", { deleted: task.id });
		});
		return { ok: true };
	},
	/** Shows the terminal of a task. One that was closed comes back with its own session. */
	async "task.open"({ id }) {
		this.db.tx(() => this.openTerminal(id));
		const now = () => this.partner(this.newest(this.task(id)));
		for (let i = 0; i < 250 && now().state === "open" && !this.links.has(now().id); i++) { this.pump(); await sleep(100); }
		need(now().state === "open" && this.links.has(now().id), "终端没有打开，请再试一次");
		return { task: this.taskView(this.newest(this.task(id))) };
	},
	async "task.diff"({ id }) {
		const task = this.task(id);
		if (!task.base_commit) return { diff: "", truncated: false };
		const parts = [];
		for (const repo of this.lastReport(task)?.evidence.repos ?? []) if (repo.from) parts.push(await git(join(task.worktree, repo.path), "diff", "--no-color", "--no-ext-diff", `--src-prefix=a/${repo.path}/`, `--dst-prefix=b/${repo.path}/`, repo.from, repo.to).catch(() => ""));
		parts.unshift(await git(need(this.project(task.project), `项目 ${task.project} 已经移除，看不了改动`).dir, "diff", "--no-color", "--no-ext-diff", `${task.base_commit}...${task.merged_commit ?? task.branch}`));
		const diff = parts.filter(Boolean).join("\n"), limit = 1024 * 1024;
		return { diff: diff.length > limit ? diff.slice(0, limit) : `${diff}\n`, truncated: diff.length > limit };
	},
	"decision.answer"({ key, ...params }) { this.once("decision.answer", key, () => this.answer(params)); return { decision: this.decisionView(this.db.get("SELECT * FROM decisions WHERE id=?", Number(params.id))) }; },
	/** Another answer, while the agent is still at it. */
	"decision.change"({ key, ...params }) { this.once("decision.change", key, () => this.changeAnswer(params)); return { decision: this.decisionView(this.db.get("SELECT * FROM decisions WHERE id=?", Number(params.id))) }; },
	"persona.list"() { return { files: this.persona.list(), tone: this.persona.tone(), memory: this.persona.memory() }; },
	"persona.save"(params) { return { file: this.persona.save(params) }; },
	"persona.tone"({ name }) { this.persona.setTone(name); return { tone: this.persona.tone() }; },
	"schedule.list"() { return { schedules: this.db.all("SELECT * FROM schedules ORDER BY id").map((row) => this.scheduleView(row)) }; },
	"schedule.toggle"({ id, enabled }) {
		const row = need(this.db.get("SELECT * FROM schedules WHERE id=?", Number(id)), `没有定时 ${id}`);
		if (typeof enabled !== "boolean") throw new RpcError(-32602, "enabled 要是 true 或 false");
		if (enabled !== !!row.enabled) this.db.update("schedules", row.id, { enabled, ...(enabled ? { next_run_at: nextRun(row.when_text, this.now()) } : {}) });
		this.event("schedule", { scheduleId: row.id });
		return { schedule: this.scheduleView(this.db.get("SELECT * FROM schedules WHERE id=?", row.id)) };
	},
	"schedule.delete"({ id }) {
		const row = need(this.db.get("SELECT * FROM schedules WHERE id=?", Number(id)), `没有定时 ${id}`);
		this.db.tx(() => {
			this.db.run("DELETE FROM schedules WHERE id=?", row.id);
			this.event("schedule", { deleted: row.id });
		});
		return { ok: true };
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

// What the tools in tools.mjs do. The second argument tells what the bot is at: see `tool()`.
const TOOLS = {
	project_list() {
		const rows = this.db.all("SELECT * FROM projects ORDER BY name");
		return [
			rows.length ? rows.map((row) => `- ${row.name}${JSON.parse(row.aliases).length ? `（也叫 ${JSON.parse(row.aliases).join("、")}）` : ""}：${row.dir}${row.check_cmd ? `，检查命令 ${row.check_cmd}` : ""}${JSON.parse(row.memory).length ? `，记住的事：${JSON.parse(row.memory).join("；")}` : ""}`).join("\n") : "还没有项目。请用户说要管哪些目录，再用 project_add 加进来。",
			`新项目默认建在 ${usualPlace(rows.map((row) => row.dir))}。`,
		].join("\n");
	},
	task_list({ task: id }) {
		const tasks = id ? [this.task(id)] : this.live();
		return tasks.map((task) => say.taskMemory(this.taskView(this.task(task.id)))).join("\n\n") || "现在没有进行中的任务。";
	},
	task_dispatch({ project: named, dir, name, title, goal, continues, readonly = false, review = false, model }, { spoke, tasks, said, message }) {
		// A report must never start new work by itself, or one task could breed others without end.
		need(spoke || !tasks.length, `现在在处理任务 #${tasks[0]}，不能派新任务。只有用户说了，或定时有变化时才能派`);
		const from = continues ? this.task(continues) : undefined;
		need(!from || !isLive(from.status), `任务 #${continues} 还没结束，用 task_reply 把话转过去`);
		this.settledByUser(message, spoke);
		const project = named || from?.project ? need(this.findProject(named || from.project), `没有项目“${named || from?.project}”。先用 project_list 看有哪些项目`) : undefined;
		need(!project || !dir, "填了 project 就不能填 dir");
		if (model && !/^[^/\s]+\/\S+$/.test(model)) throw refuse("model 要写成 provider/id");
		const place = dir && expand(dir), files = join(this.home, "files"), owner = place && this.db.all("SELECT * FROM projects").find((row) => `${place}/`.startsWith(`${row.dir}/`));
		need(!place || !`${place}/`.startsWith(`${this.home}/`) || place.startsWith(files + sep), "这个目录是 Bot 自己用的，换一个");
		need(!owner, `${place} 在项目 ${owner?.name} 里，填 project`);
		// The same words never start the same thing twice.
		const twin = message && this.db.get("SELECT tasks.* FROM routes JOIN tasks ON tasks.id=routes.task_id WHERE message=? AND made=1 AND title=?", message, text(title, "title"));
		if (twin) return `这件已经派出去了：任务 #${twin.id}「${twin.title}」。`;
		const task = this.create({ title: text(title, "title"), goal: text(goal, "goal"), project, dir: place, readonly, review, model, name, from, words: said || goal, message });
		return `已派出任务 #${task.id}「${task.title}」${project ? `，项目 ${project.name}` : ""}。${task.status === "queued" ? `手上已经有 ${this.config.maxPartners} 件，它在排队。` : ""}有结果会叫醒你，不用等。`;
	},
	task_reply({ task: id, text: words }, { spoke, message }) {
		const task = this.newest(this.task(id));
		text(words, "text");
		if (!spoke) {
			// Woken for a stuck task: the bot's own words, never the user's.
			need(["unconfirmed", "running", "reviewing"].includes(task.status), `任务 #${id} 现在是“${stateName(task.status)}”，不能替用户说话`);
			if (this.waitingReport(task)) this.giveBack(task, words); else this.sendBack(task, words);
			return `已告诉任务 #${task.id}。`;
		}
		this.settledByUser(message, spoke);
		if (message && this.db.get("SELECT 1 FROM routes WHERE message=? AND task_id=?", message, task.id)) return `这句已经转给任务 #${task.id} 了，不用再转。`;
		const asks = this.pending(task, "choice").length > 0, got = this.wish(task, words.trim(), { message });
		if (got.id !== task.id) return `「${task.title}」接着做了，现在是任务 #${got.id}。${got.status === "queued" ? "它在排队。" : ""}`;
		return asks ? `已转给「${task.title}」。它问用户的问题还在等用户点卡片，提醒他一句。` : `已转给「${task.title}」。`;
	},
	ask_which({ tasks: ids }, { spoke, said, message }) {
		need(spoke && said && message, "只有用户刚说了话才能问");
		need(!this.db.get("SELECT 1 FROM routes WHERE message=?", message), "这句已经转出去了，不用再问");
		need(!this.db.get("SELECT 1 FROM decisions WHERE json_extract(source,'$.type')='which' AND json_extract(source,'$.message')=?", message), "已经问过了，等他选");
		this.askWhich(ids, { message, said });
		return "卡片已经出现，等他点。选好后服务会直接转过去，不用你做什么，也不用再说一遍。";
	},
	task_judge({ task: id, report: reportId, verdict, reason }) {
		const task = this.task(id), waiting = this.waitingReport(task);
		need(waiting?.id === Number(reportId), waiting ? `任务 #${id} 等着判断的是编号 ${waiting.id}，不是 ${reportId}` : `任务 #${id} 现在没有等着判断的汇报`);
		if (verdict === "pass") {
			need(waiting.payload.status === "done", "没有做完，不能通过。用 return 说明还要做什么");
			this.pass(task, waiting, String(reason ?? "").trim());
			return `「${task.title}」通过了，结果卡片已经给用户，不用再说。`;
		}
		this.giveBack(task, text(reason, "reason"));
		return this.task(id).status === "awaiting_user" ? `「${task.title}」退回次数用完了，已转给用户决定。` : `「${task.title}」已退回。`;
	},
	/** The model may guess which one; the service looks at the user's own words. Without a clear name the user picks. */
	task_stop({ task: id, quote = "", all = false }, { spoke, said }) {
		need(spoke, "只有用户说停才能停");
		const live = this.live(), task = id ? this.newest(this.task(id)) : undefined, ask = () => { this.askStop(); return "没停任何一件：用户没说清是哪件。卡片已经出现，等他点，不用再问一遍。"; };
		if (!live.length) return "现在没有在做的事，不用停。";
		if (all) {
			if (unclearStop(said) || live.length > 1 && (!saysAll(said) || namesAny(said, live))) return ask();
			for (const item of live) this.stopTask(item);
			return "都停下了，改动都留着。";
		}
		if (task && !isLive(task.status)) return `「${task.title}」已经结束了，不用停。`;
		const clear = task && (live.length === 1 && !unclearStop(said) ? !realName(said) || names(said, quote, task, live) : names(said, quote, task, live));
		if (!clear) return ask();
		this.stopTask(task);
		return `「${task.title}」停下了，改动都留着。${live.length > 1 ? "别的照常做。" : ""}`;
	},
	remember({ text: words, project }, { spoke }) {
		need(spoke, "只有用户说了才能记");
		this.remember(text(words, "text"), project);
		return "记下了，卡片会给用户看，不用再说一遍。";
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
