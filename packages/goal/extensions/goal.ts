import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { hasActiveSessionJobs } from "@maxiaochao/pi-toolkit-core/session-jobs";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { runCheck as spawnCheck, type CheckResult } from "../src/check-runner.ts";
import { canReview, evaluate, findEvaluator, recentActivity } from "../src/evaluator.ts";
import { fingerprint } from "../src/fingerprint.ts";
import { GOAL_NAME, isThinkingLevel, JUDGE_MODEL, parseGoalFile, THINKING_LEVELS, type GoalFile, type ThinkingLevel } from "../src/goal-file.ts";
import { collectEvidence, type EvidenceRepo } from "../src/judge.ts";
import { copyGoal } from "../src/workspace.ts";

const OUTPUT_TAIL_CHARS = 8000;
const HISTORY_TAIL_CHARS = 16_000;
const STATE_ENTRY = "goal-state";
const VERDICT_ENTRY = "goal-verdict";
const STATUS_KEY = "goal";
const LOG_WIDGET_KEY = "goal-log";
const COMPLETE_MESSAGE = "goal-complete";
export const MAX_CHECK_FIXES = 2;
const RESUME_HINT = "After fixing the cause, run /goal resume to keep the original Git baseline.";
const REPORT_HINT = "Tell the user to run /goal resume after the fix. Do not recommend stopping or starting a new run.";
const SUBCOMMANDS = ["start", "status", "resume", "stop"];
const WRITE_TOOLS = new Set(["write", "edit", "apply_patch", "multi_edit", "notebook_edit"]);
const USAGE = "usage: /goal <task> | start <name> | status | resume | stop";

type GoalStatus = "active" | "complete" | "blocked" | "stopped";

export interface GoalState {
	name: string;
	// Identifies one run across resumes, so a review sees only that run's earlier verdicts. Absent in older sessions.
	run?: string;
	status: GoalStatus;
	lastCheck?: CheckResult["status"];
	retryInitialCheck?: boolean;
	check: string;
	judge: string;
	judgeModel: string;
	judgeThinking?: ThinkingLevel;
	// Commit each listed repository started from, keyed by its path from the goal root; the evaluator sees every change since.
	bases: Record<string, string>;
	// Goals started before `repos` existed saved only the root repository's commit.
	base?: string;
	failures: number;
	maxFailures: number;
	// Times the independent evaluator corrected the check files since the goal started or resumed.
	checkFixes?: number;
	// Paths of the goal file or goal directory and the protected paths, with their SHA-256 at start.
	locked: Record<string, string>;
	reason?: string;
	// Completion note the worker has not seen yet; the next prompt carries it.
	unannounced?: string;
	// Set once the user moves on to a new goal; the finished one leaves the footer.
	dismissed?: boolean;
}

type Command =
	| { kind: "status" | "resume" | "stop" }
	| { kind: "start"; name: string }
	| { kind: "interview"; task: string };

export function parseCommand(args: string): Command {
	const text = args.trim();
	if (!text || text === "status") return { kind: "status" };
	if (text === "resume" || text === "stop") return { kind: text };
	const [first, ...rest] = text.split(/\s+/);
	if (first === "start" && rest.length === 1) return { kind: "start", name: rest[0] };
	if (first === "start" && rest.length === 0) throw new Error(USAGE);
	return { kind: "interview", task: text };
}

const goalsDir = (cwd: string) => join(cwd, CONFIG_DIR_NAME, "goals");

function checkSource(goal: GoalState) {
	const dir = `${CONFIG_DIR_NAME}/goals/${goal.name}`;
	const hash = goal.locked[dir];
	return hash ? { dir, hash } : undefined;
}

// Outside the locked goal directory; each round overwrites them, so `tail -f` follows the current one.
export const logPaths = (ctx: ExtensionContext, name: string) => {
	const dir = join(tmpdir(), "pi-goal", ctx.sessionManager.getSessionId(), name);
	return { check: join(dir, "check.log"), review: join(dir, "review.log") };
};

const shellQuote = (path: string) => (/^[A-Za-z0-9_./:-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

interface GoalConfig {
	judgeModel?: string;
	judgeThinking?: ThinkingLevel;
}

export function readGoalConfig(): GoalConfig {
	const file = join(getAgentDir(), "goal.json");
	if (!existsSync(file)) return {};
	let config: { judgeModel?: unknown; judgeThinking?: unknown };
	try {
		config = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${file} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
	}
	const { judgeModel, judgeThinking } = config;
	if (judgeModel !== undefined && (typeof judgeModel !== "string" || !JUDGE_MODEL.test(judgeModel))) throw new Error(`${file}: judgeModel must be \`provider/model\` of a tool-capable chat model`);
	if (judgeThinking !== undefined && !isThinkingLevel(judgeThinking)) throw new Error(`${file}: judgeThinking must be one of: ${THINKING_LEVELS.join(", ")}`);
	return { judgeModel: judgeModel as string | undefined, judgeThinking };
}

function repoPath(cwd: string, path: string): string {
	return relative(cwd, isAbsolute(path) ? path : resolve(cwd, path.replace(/^@/, ""))).split("\\").join("/");
}

const isUnder = (path: string, locked: string) => path === locked || path.startsWith(`${locked}/`);

function changedLock(cwd: string, goal: GoalState): string | undefined {
	return Object.entries(goal.locked).find(([path, hash]) => fingerprint(cwd, path) !== hash)?.[0];
}

function patchPaths(patch: string): string[] {
	return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)].map((m) => (m[1] ?? m[2]).trim());
}

function bashWrites(command: string, path: string): boolean {
	const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(>>?|\\btee\\b|\\bsed\\s+-i|\\bmv\\b|\\bcp\\b|\\brm\\b|\\bchmod\\b|\\bln\\b|\\btruncate\\b)[^;&|]*${escaped}(?=$|[/\\s'"\`;&|)<>])`).test(command);
}

function lockedWrite(toolName: string, input: Record<string, unknown>, cwd: string, locked: string[]): string | undefined {
	if (WRITE_TOOLS.has(toolName)) {
		const paths: string[] = [];
		for (const key of ["path", "file_path", "filePath"]) {
			if (typeof input[key] === "string") paths.push(input[key] as string);
		}
		for (const key of ["patch", "input"]) {
			if (typeof input[key] === "string") paths.push(...patchPaths(input[key] as string));
		}
		const hit = paths.map((path) => repoPath(cwd, path)).find((path) => locked.some((item) => isUnder(path, item)));
		if (hit) return hit;
	}
	if (typeof input.command === "string") return locked.find((path) => bashWrites(input.command as string, path));
	return undefined;
}

function tail(text: string, limit = OUTPUT_TAIL_CHARS): string {
	return text.length > limit ? `…${text.slice(-limit)}` : text;
}

function earlierVerdicts(ctx: ExtensionContext, goal: GoalState): string {
	const verdicts: string[] = [];
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "custom" || entry.customType !== VERDICT_ENTRY) continue;
		const { run, attemptId: _attemptId, ...verdict } = entry.data as { run?: string; attemptId?: string };
		if (run && run === goal.run) verdicts.push(JSON.stringify(verdict));
	}
	return tail(verdicts.join("\n"), HISTORY_TAIL_CHARS);
}

const STOP_AND_EXPLAIN = "do not work around it; stop and explain why with the evidence. The independent evaluator decides: it corrects a wrong check itself, and hands the goal to the user when only they can resolve it";

function startMessage(name: string, goal: GoalFile, locked: string[], repos: string[]): string {
	return [
		`[Goal: ${name}] Work on the goal below until it is done. Each time you stop, Pi runs \`${goal.check}\`, then an independent evaluator judges the change against the rubric below, and sends you back while either fails, at most ${goal.maxFailures} times in a row.`,
		`- ${locked.join(", ")} decide whether the goal is done and are locked while it runs. If the check, the rubric or the goal looks wrong or harmful, ${STOP_AND_EXPLAIN}.`,
		`- Pi collects the diff from these Git repositories: ${repos.join(", ")}. Work outside them does not count.`,
		`- Publishing and releasing are ${goal.publish === "allowed" ? "allowed" : "not allowed"}.`,
		"- While you work, run only the tests or single check steps that cover your change. Do not run the full check: Pi runs it when you stop. Before you stop, end every background job that could interfere with it, for example by using the same device, port or files.",
		"- Nobody will answer questions while the goal runs. Where the goal is ambiguous, choose the reading it supports best, continue, and list that choice in your report.",
		`- If the next step needs something the goal does not allow (Off limits, publishing), or something outside your reach blocks you, ${STOP_AND_EXPLAIN}.`,
		"", "## Judge rubric", goal.judge,
		"",
		goal.body,
	].join("\n");
}

export default function (pi: ExtensionAPI, review = evaluate) {
	const interview = readFileSync(new URL("../prompts/interview.md", import.meta.url), "utf8");
	let state: GoalState | undefined;
	let reportingBlock = false;
	let workspace: string | undefined;
	const discardWorkspace = () => {
		const old = workspace;
		workspace = undefined;
		if (old) rmSync(old, { recursive: true, force: true });
	};
	const debugHint = () => workspace
		? `\nDisposable debug copy: ${workspace}\nUse the newest debug copy to import helpers and run single check steps, never the locked originals. Leave the full check to Pi. Set GOAL_DIR to that path for your own commands. Pi checks a separate fresh copy. Keep your work outside both copies.`
		: "";
	let pending: { label: string; log?: string } | undefined;
	// The settle-time check and review run outside the chat, so the footer and log widget are the only sign they are running.
	let phase: { label: string; since: number; log?: string } | undefined;
	let shownLogWidget: string | undefined;
	let cwd = process.cwd();

	const elapsed = (since: number) => {
		const seconds = Math.floor((Date.now() - since) / 1000);
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
	};

	const showStatus = (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		const text = pending ? `🎯 ${pending.label}`
			: state?.status === "active" && phase ? `🎯 ${state.name} · ${phase.label} ${elapsed(phase.since)} · failures ${state.failures}/${state.maxFailures}`
			: state?.status === "active" ? `🎯 ${state.name} · failures ${state.failures}/${state.maxFailures}`
			: state?.status === "blocked" ? `🎯 ${state.name} blocked · /goal resume`
			: state?.status === "complete" && !state.dismissed ? ctx.ui.theme.fg("success", `✅ ${state.name} complete`)
			: undefined;
		ctx.ui.setStatus(STATUS_KEY, text);
		const log = phase?.log ?? pending?.log;
		const widget = log ? `tail -f ${shellQuote(log)}` : undefined;
		if (widget !== shownLogWidget) {
			shownLogWidget = widget;
			ctx.ui.setWidget?.(LOG_WIDGET_KEY, widget ? [ctx.ui.theme.fg("dim", widget)] : undefined, { placement: "belowEditor" });
		}
	};

	const save = (ctx: ExtensionContext, next: GoalState) => {
		state = next;
		pi.appendEntry(STATE_ENTRY, next);
		if (next.status !== "active") discardWorkspace();
		showStatus(ctx);
	};

	const blockCopyError = (ctx: ExtensionContext, goal: GoalState, error: unknown) => {
		const reason = `Could not prepare the check workspace: ${error instanceof Error ? error.message : String(error)}`;
		save(ctx, { ...goal, status: "blocked", reason });
		ctx.ui.notify(`${reason}\n${RESUME_HINT}`, "error");
		return `Goal ${goal.name} is blocked. ${reason}\nStop and report without further tools. ${REPORT_HINT}`;
	};

	const refreshWorkspace = (ctx: ExtensionContext, goal: GoalState) => {
		try {
			discardWorkspace();
			const source = checkSource(goal);
			if (source) workspace = copyGoal(ctx.cwd, source, "debug");
		} catch (error) {
			return blockCopyError(ctx, goal, error);
		}
	};

	const restore = (ctx: ExtensionContext) => {
		cwd = ctx.cwd;
		reportingBlock = false;
		state = undefined;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === STATE_ENTRY) state = entry.data as GoalState;
		}
		if (state && !state.bases) state = { ...state, bases: state.base ? { ".": state.base } : {} };
		if (state?.status === "active") refreshWorkspace(ctx, state);
		else discardWorkspace();
		showStatus(ctx);
	};

	// A goal is `<name>/goal.md` with its acceptance files beside it, or a lone `<name>.md` from 0.1.0.
	// The whole goal directory is locked, so its acceptance files need no `protect` entry.
	const readGoal = (ctx: ExtensionContext, name: string): { goal: GoalFile; locked: Record<string, string>; dir?: string } => {
		if (!GOAL_NAME.test(name)) throw new Error(`goal names use lowercase letters, digits and hyphens: ${name}`);
		const dir = repoPath(ctx.cwd, join(goalsDir(ctx.cwd), name));
		const inDir = `${dir}/goal.md`;
		const lone = `${dir}.md`;
		const hasDir = existsSync(resolve(ctx.cwd, inDir));
		const hasLone = existsSync(resolve(ctx.cwd, lone));
		if (hasDir && hasLone) throw new Error(`both ${inDir} and ${lone} exist; keep one`);
		if (!hasDir && !hasLone) throw new Error(`${inDir} does not exist; run /goal <task> to write it`);
		const file = hasDir ? inDir : lone;
		let goal: GoalFile;
		try {
			goal = parseGoalFile(readFileSync(resolve(ctx.cwd, file), "utf8"));
		} catch (error) {
			throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
		}
		const locked: Record<string, string> = {};
		for (const path of [hasDir ? dir : file, ...goal.protect.map((item) => repoPath(ctx.cwd, item))]) {
			locked[path] = fingerprint(ctx.cwd, path);
			if (locked[path] === "missing") throw new Error(`${file}: protected path ${path} does not exist`);
		}
		return { goal, locked, dir: hasDir ? dir : undefined };
	};

	const runCheck = (ctx: ExtensionContext, goal: GoalState) => spawnCheck(goal.check, ctx.cwd, logPaths(ctx, goal.name).check, ctx.signal, checkSource(goal));

	const during = async <T>(ctx: ExtensionContext, label: string, work: () => Promise<T>, log?: string): Promise<T> => {
		phase = { label, since: Date.now(), log };
		showStatus(ctx);
		const timer = setInterval(() => showStatus(ctx), 1000);
		timer.unref?.();
		try {
			return await work();
		} finally {
			clearInterval(timer);
			phase = undefined;
			showStatus(ctx);
		}
	};

	const git = async (dir: string, ...args: string[]) => {
		const result = await pi.exec("git", args, { cwd: dir });
		return result.code === 0 ? result.stdout.trim() : undefined;
	};

	// Keys are repository top levels relative to the goal root, so `a/b` inside repository `a` becomes `a`.
	const headCommits = async (ctx: ExtensionContext, repos: string[]): Promise<Record<string, string>> => {
		const root = realpathSync(ctx.cwd);
		const bases: Record<string, string> = {};
		for (const repo of repos) {
			const dir = resolve(ctx.cwd, repo);
			const top = existsSync(dir) ? await git(dir, "rev-parse", "--show-toplevel") : undefined;
			if (!top) throw new Error(`repos: ${repo} is not a Git repository; the evaluator needs one to see what changed`);
			const head = await git(top, "rev-parse", "HEAD");
			if (!head) throw new Error(`repos: ${repo} has no commit yet; commit once so the evaluator can see what changed`);
			bases[relative(root, realpathSync(top)).split("\\").join("/") || "."] = head;
		}
		return bases;
	};

	// Locked files still lock when Git ignores them, but they then live only on this machine.
	const warnUncommittable = async (ctx: ExtensionContext, locked: string[]) => {
		for (const path of locked) {
			const full = resolve(ctx.cwd, path);
			const dir = statSync(full).isDirectory() ? full : dirname(full);
			const top = await git(dir, "rev-parse", "--show-toplevel");
			const ignored = top !== undefined && (await pi.exec("git", ["check-ignore", "-q", full], { cwd: top })).code === 0;
			if (!top || ignored) ctx.ui.notify(`${path} is ${top ? "ignored by Git" : "outside any Git repository"}, so it cannot be committed with the goal${path.startsWith(`${CONFIG_DIR_NAME}/`) ? `; in .gitignore, ignore \`${CONFIG_DIR_NAME}/*\` rather than \`${CONFIG_DIR_NAME}/\`, then add \`!${CONFIG_DIR_NAME}/goals/\`` : ""}.`, "warning");
		}
	};

	type JudgeOutcome = { kind: "verdict"; pass: boolean; reason: string } | { kind: "fixed"; dir: string; reason: string } | { kind: "aborted" } | { kind: "broken"; reason: string };

	const runJudge = async (ctx: ExtensionContext, goal: GoalState, check: CheckResult): Promise<JudgeOutcome> => {
		try {
			const root = realpathSync(ctx.cwd);
			const repos: EvidenceRepo[] = Object.entries(goal.bases).map(([label, base]) => ({ dir: resolve(root, label), label, base }));
			const evidence = await collectEvidence((command, args, dir) => pi.exec(command, args, { cwd: dir }), repos);
			const { goal: { body, publish }, dir } = readGoal(ctx, goal.name);
			// Only a goal directory holds check files apart from goal.md, and only it is locked as a whole.
			const fixable = dir && goal.locked[dir] && (goal.checkFixes ?? 0) < MAX_CHECK_FIXES ? dir : undefined;
			const history = earlierVerdicts(ctx, goal);
			const prompt = [
				`Goal ${goal.name} (publish: ${publish})`, body, `Rubric:\n${goal.judge}`,
				`Check: ${goal.check}`, ...(dir ? [`GOAL_DIR is a fresh copy of ${dir}. Inspect the originals in ${dir}; any authorized fix_verify edits belong there.`] : []),
				`Check status: ${check.status}`, `Exit: ${check.code}`, tail(check.stdout + "\n" + check.stderr),
				`Recent worker activity:\n${recentActivity(ctx)}`,
				...(history ? [`Earlier verdicts of this run, oldest first:\n${history}`] : []), evidence,
			].join("\n");
			const verdict = await review(ctx, goal.judgeModel, prompt, check.status === "passed", goal.judgeThinking, fixable && resolve(root, fixable), logPaths(ctx, goal.name).review);
			pi.appendEntry(VERDICT_ENTRY, { ...verdict, run: goal.run });
			const reason = [verdict.decision + ": " + verdict.summary, ...verdict.evidence, verdict.next_action].filter(Boolean).join("\n");
			if (verdict.decision === "fix_verify") {
				if (!fixable) return { kind: "broken", reason: `the independent evaluator found the check defective, and ${dir ? `it was already corrected ${MAX_CHECK_FIXES} times` : "a lone goal file has no check files it may correct"}.\n${reason}` };
				if (fingerprint(ctx.cwd, fixable) === goal.locked[fixable]) return { kind: "broken", reason: `the independent evaluator found the check defective but did not correct it.\n${reason}` };
				return { kind: "fixed", dir: fixable, reason };
			}
			if (verdict.decision === "blocked") return { kind: "broken", reason };
			return { kind: "verdict", pass: verdict.decision === "complete", reason };
		} catch (error) {
			if (ctx.signal?.aborted) return { kind: "aborted" };
			return { kind: "broken", reason: `the independent evaluator could not run: ${error instanceof Error ? error.message : String(error)}` };
		}
	};

	const reviewCheck = async (ctx: ExtensionContext, goal: GoalState, result: CheckResult) => {
		const before = state;
		const reviewLog = logPaths(ctx, goal.name).review;
		if (result.status === "timed_out") ctx.ui.notify(`Check timed_out (exit 124). Independent evaluator log: ${reviewLog}`, "warning");
		const verdict = await during(ctx, result.status === "timed_out" ? "reviewing (check timed_out)" : "reviewing", () => runJudge(ctx, goal, result), reviewLog);
		if (state !== before || ctx.signal?.aborted || verdict.kind === "aborted") return;
		const reviewed = { ...goal, lastCheck: result.status };
		if (verdict.kind === "fixed") {
			reviewed.locked = { ...goal.locked, [verdict.dir]: fingerprint(ctx.cwd, verdict.dir) };
			reviewed.checkFixes = (goal.checkFixes ?? 0) + 1;
		}
		const changed = changedLock(ctx.cwd, reviewed);
		if (changed) return { reviewed, verdict: { kind: "broken" as const, reason: `${changed} changed during the run${verdict.kind === "broken" ? `. ${verdict.reason}` : ""}` } };
		return { reviewed, verdict };
	};

	const requireNoGoal = () => {
		if (state?.status === "blocked") {
			throw new Error(`Goal ${state.name} is paused. ${RESUME_HINT} Use /goal stop only to abandon this run.`);
		}
		if (state?.status === "active") {
			throw new Error(`goal ${state.name} is ${state.status}; run /goal stop first`);
		}
	};

	const describe = (ctx: ExtensionContext): string => {
		if (pending) return `Goal ${pending.label}`;
		if (!state) return "No goal in this session. Run /goal <task> to set one up.";
		const lines = [`Goal ${state.name}: ${state.status}`, `check: ${state.check}`, `repos: ${Object.keys(state.bases).join(", ")}`];
		if (state.lastCheck) lines.push(`last check: ${state.lastCheck}`);
		if (workspace) lines.push(`debug copy: ${workspace}`);
		lines.push(`judge: ${state.judgeModel}${state.judgeThinking ? ` (thinking: ${state.judgeThinking})` : ""}`);
		if (state.status === "active") lines.push(`failures in a row: ${state.failures}/${state.maxFailures}`);
		if (state.checkFixes) lines.push(`check corrections by the independent evaluator: ${state.checkFixes}/${MAX_CHECK_FIXES}`);
		if (state.status === "active" && phase) lines.push(`now: ${phase.label} (${elapsed(phase.since)})`);
		const logs = logPaths(ctx, state.name);
		lines.push(`logs of the latest round (tail -f): ${logs.check}, ${logs.review}`);
		if (state.reason) lines.push(`reason: ${state.reason}`);
		if (state.status === "blocked" || state.status === "stopped") lines.push(RESUME_HINT);
		return lines.join("\n");
	};

	// `locked` starts with the goal directory or the lone goal file.
	const requireEvaluator = (ctx: ExtensionContext, judge: string, locked: Record<string, string>) => {
		try {
			findEvaluator(ctx, judge);
		} catch (error) {
			const [path] = Object.keys(locked);
			throw new Error(`${(error as Error).message}\nChange judge_model in ${path.endsWith(".md") ? path : `${path}/goal.md`}. judgeModel in goal.json applies only to new goals.`);
		}
	};

	const start = async (ctx: ExtensionContext, name: string, previous?: GoalState) => {
		if (!previous) requireNoGoal();
		const { goal, locked } = readGoal(ctx, name);
		requireEvaluator(ctx, goal.judgeModel, locked);
		const bases = await headCommits(ctx, goal.repos);
		if (previous) for (const repo of Object.keys(bases)) bases[repo] = previous.bases[repo] ?? bases[repo];
		let next: GoalState = { name, run: previous ? previous.run : randomUUID(), status: "active", check: goal.check, judge: goal.judge, judgeModel: goal.judgeModel, judgeThinking: goal.judgeThinking ?? readGoalConfig().judgeThinking, bases, failures: 0, maxFailures: goal.maxFailures, locked };
		const logs = logPaths(ctx, name);
		let feedback = "";
		if (!previous || previous.retryInitialCheck) {
			await warnUncommittable(ctx, Object.keys(locked));
			ctx.ui.notify(`Starting ${name}: checking whether the goal is already met. Output: ${logs.check}`, "info");
			// Only a timeout needs diagnosis before the worker starts. Recheck a corrected probe.
			while (true) {
				pending = { label: `${name} · initial check: ${goal.check}`, log: logs.check };
				showStatus(ctx);
				const result = await runCheck(ctx, next);
				if (result.status === "aborted" || ctx.signal?.aborted) return;
				const changed = changedLock(ctx.cwd, next);
				if (changed) throw new Error(`${changed} changed during the initial check`);
				if (result.status === "passed") {
					if (previous) save(ctx, { ...next, status: "stopped", retryInitialCheck: true, lastCheck: "passed", reason: "the check already passes" });
					throw new Error("the check already passes. Review the goal and check before starting a new run.");
				}
				next.lastCheck = result.status;
				if (result.status !== "timed_out") break;
				pending = { label: `${name} · initial check timed_out · reviewing`, log: logs.review };
				showStatus(ctx);
				const review = await reviewCheck(ctx, next, result);
				if (!review) return;
				const { verdict, reviewed } = review;
				next = reviewed;
				if (verdict.kind === "broken") {
					save(ctx, { ...next, status: "blocked", retryInitialCheck: true, reason: verdict.reason });
					ctx.ui.notify(`Goal ${name} is blocked: ${verdict.reason}\n${RESUME_HINT}`, "error");
					return;
				}
				if (verdict.kind === "fixed") continue;
				feedback = `\n\nInitial check timed_out (exit 124). Independent evaluator:\n${verdict.reason}`;
				break;
			}
		}
		if (refreshWorkspace(ctx, next)) return;
		save(ctx, next);
		ctx.ui.notify(`Goal ${name} ${previous ? "resumed with the original Git baseline" : "started"}. Failures: 0/${goal.maxFailures}.\nFollow each round with: tail -f ${logs.check} ${logs.review}`, "info");
		pi.sendMessage({ customType: "goal-start", content: startMessage(name, goal, Object.keys(locked), Object.keys(bases)) + feedback + debugHint(), display: false }, { triggerTurn: true });
	};

	// An active goal (after a failed model call, Escape, or session reload) continues with its current count and locks.
	// A blocked or stopped goal reloads the goal file, keeps existing repo start commits, adds new repos at HEAD, and resets failures.
	const resume = async (ctx: ExtensionContext) => {
		if (!state || state.status === "complete") throw new Error("no active, blocked or stopped goal to resume");
		if (state.status === "active") {
			try {
				requireEvaluator(ctx, state.judgeModel, state.locked);
			} catch (error) {
				// Blocking unlocks the goal file, so the user can change the model and resume.
				const reason = (error as Error).message;
				save(ctx, { ...state, status: "blocked", reason });
				throw new Error(`Goal ${state.name} is blocked. ${reason}\n${RESUME_HINT}`);
			}
			if (refreshWorkspace(ctx, state)) return;
			ctx.ui.notify(`Continuing ${state.name}. Failures: ${state.failures}/${state.maxFailures}.`, "info");
			pi.sendMessage({ customType: "goal-resume", content: `[Goal: ${state.name}] Continue working on the goal until both the check script and the independent evaluator pass. Follow the rules from the goal start.${debugHint()}`, display: false }, { triggerTurn: true });
			return;
		}
		await start(ctx, state.name, state);
	};

	const blockForTamper = (ctx: ExtensionContext, goal: GoalState, changed: string) => {
		save(ctx, { ...goal, status: "blocked", reason: `${changed} changed during the run` });
		ctx.ui.notify(`Goal ${goal.name} is blocked: ${changed} changed during the run. ${RESUME_HINT}`, "error");
		return `Goal ${goal.name} is blocked: ${changed} changed during the run, and it decides whether the goal is done. Stop working on the goal and report what changed it and why, following the goal's Report section. ${REPORT_HINT}`;
	};

	// The worker's last reply was written before this check ran, so the verdict must stand out below it.
	pi.registerMessageRenderer(COMPLETE_MESSAGE, (message, { outputPad }, theme) => {
		const [title = "", ...rest] = String(message.content).split("\n");
		return new Text([theme.fg("success", theme.bold(title)), ...rest.map((line) => theme.fg("muted", line))].join("\n"), outputPad, 0);
	});

	pi.on("session_start", async (_event, ctx) => restore(ctx));
	pi.on("session_tree", async (_event, ctx) => restore(ctx));
	pi.on("session_shutdown", (_event, ctx) => {
		discardWorkspace();
		if (shownLogWidget !== undefined) {
			shownLogWidget = undefined;
			if (ctx?.hasUI) ctx.ui.setWidget?.(LOG_WIDGET_KEY, undefined, { placement: "belowEditor" });
		}
	});
	pi.on("agent_settled", () => { reportingBlock = false; });
	pi.on("before_agent_start", (event, ctx) => {
		if (state?.status === "complete" && state.unannounced) {
			const content = state.unannounced;
			save(ctx, { ...state, unannounced: undefined });
			return { message: { customType: COMPLETE_MESSAGE, content, display: true } };
		}
		if (state?.status === "active" && workspace) return { systemPrompt: event.systemPrompt + debugHint() };
		if (state?.status !== "blocked") return;
		return { systemPrompt: `${event.systemPrompt}\n\nGoal ${state.name} is paused. ${REPORT_HINT} A clean Git working tree is not required to resume.` };
	});

	pi.on("tool_call", async (event, ctx) => {
		// A blocked goal unlocks its files; the report turn must not edit the check or invoke it by hand.
		if (reportingBlock) return { block: true, terminate: true, reason: "Goal blocked. Report the blocker without further tools." };
		if (state?.status !== "active") return;
		const hit = lockedWrite(event.toolName, event.input as Record<string, unknown>, ctx.cwd, Object.keys(state.locked));
		if (hit) return { block: true, reason: `goal: ${hit} decides whether goal ${state.name} is done and is locked while it runs; if it looks wrong or harmful, ${STOP_AND_EXPLAIN}` };
	});

	// The write lock matches command text, so a script can get past it. Catch that right after the call.
	pi.on("tool_result", async (event, ctx) => {
		if (state?.status !== "active") return;
		const changed = changedLock(ctx.cwd, state);
		if (!changed) return;
		const notice = blockForTamper(ctx, state, changed);
		return { content: [...event.content, { type: "text" as const, text: `\n\ngoal: ${notice}` }], structuredContent: event.structuredContent };
	});

	pi.on("agent_before_settle", async (event, ctx) => {
		if (state?.status !== "active") return;
		const goal = state;
		if (event.outcome === "error") {
			ctx.ui.notify(`Goal ${goal.name}: the model call failed, so the check did not run and nothing was counted. The goal stays active; send a message or run /goal resume to continue.`, "warning");
			return;
		}
		if (event.outcome === "aborted") return;
		// Defer the acceptance check while another extension continues the run or background jobs are active.
		if (event.continue || hasActiveSessionJobs(ctx.sessionManager)) return;
		const sendBack = (content: string) => ({
			entries: [...event.entries, { type: "custom_message" as const, customType: "goal-check", content, display: true }],
			continue: true,
		});

		const changed = changedLock(ctx.cwd, goal);
		if (changed) return sendBack(blockForTamper(ctx, goal, changed));

		let result: CheckResult;
		try {
			result = await during(ctx, "running check", () => runCheck(ctx, goal), logPaths(ctx, goal.name).check);
		} catch (error) {
			if (state !== goal || ctx.signal?.aborted) return;
			reportingBlock = true;
			return sendBack(blockCopyError(ctx, goal, error));
		}
		if (state !== goal || ctx.signal?.aborted) return;
		const afterCheck = changedLock(ctx.cwd, goal);
		if (afterCheck) return sendBack(blockForTamper(ctx, goal, afterCheck));
		let failure = "";
		if (result.status !== "passed") {
			failure = result.status === "timed_out"
				? `the check script timed_out: \`${goal.check}\` exited 124.`
				: `the check script failed: \`${goal.check}\` exited ${result.code}.`;
			failure += `\n\n${tail(`${result.stdout}\n${result.stderr}`.trim())}\n\nFull output: ${logPaths(ctx, goal.name).check}`;
		}
		const review = await reviewCheck(ctx, goal, result);
		if (!review) return;
		const { verdict, reviewed } = review;
		const reviewLog = `Independent evaluator log: ${logPaths(ctx, goal.name).review}`;
		if (verdict.kind === "fixed") {
			const copyError = refreshWorkspace(ctx, reviewed);
			if (copyError) {
				reportingBlock = true;
				return sendBack(copyError);
			}
			save(ctx, reviewed);
			const [summary] = verdict.reason.split("\n");
			ctx.ui.notify(`Goal ${goal.name}: the independent evaluator corrected the check (${reviewed.checkFixes}/${MAX_CHECK_FIXES}): ${summary}`, "warning");
			return sendBack(`Goal ${goal.name}: the independent evaluator found the check defective and corrected it (correction ${reviewed.checkFixes} of ${MAX_CHECK_FIXES}). This round is not counted as a failure.\n${verdict.reason}\n\n${reviewLog}\n\nKeep working on the goal; the next time you stop, Pi runs the corrected check. The check files stay locked.${debugHint()}`);
		}
		if (verdict.kind === "broken") {
			save(ctx, { ...reviewed, status: "blocked", reason: verdict.reason });
			ctx.ui.notify(`Goal ${goal.name} is blocked: ${verdict.reason}\n${RESUME_HINT}`, "error");
			reportingBlock = true;
			return sendBack(`Goal ${goal.name} is blocked.\nReason: ${failure || "the check script passed, but"} ${verdict.reason}.\n\n${reviewLog}\n\nThis is outside your reach; stop working and report without further tools, following the goal's Report section. ${REPORT_HINT}`);
		}
		if (!verdict.pass) failure = `${failure || "the check script passed, but the independent evaluator rejected the change against the rubric."}\n\n${verdict.reason}\n\n${reviewLog}`;

		if (!failure) {
			const [summary] = verdict.reason.split("\n");
			const logs = logPaths(ctx, goal.name);
			const content = [
				`✅ Goal ${goal.name} is complete`,
				`Check: Pi ran \`${goal.check}\` after the last assistant reply above: exit 0, passed. Any earlier statement that the check had not passed is out of date.`,
				`Independent evaluator: ${summary}`,
				`Logs: ${logs.check} · ${logs.review}`,
			].join("\n");
			// Print mode outputs the last message, which must stay the worker's reply.
			save(ctx, { ...reviewed, status: "complete", ...(ctx.hasUI ? {} : { unannounced: content }) });
			ctx.ui.notify(`Goal ${goal.name} is complete: the check script and the independent evaluator passed.`, "info");
			if (!ctx.hasUI) return;
			return { entries: [...event.entries, { type: "custom_message" as const, customType: COMPLETE_MESSAGE, content, display: true }] };
		}

		const failures = goal.failures + 1;
		const [summary, ...detail] = failure.split("\n\n");
		const details = detail.length ? `\n\n${detail.join("\n\n")}` : "";
		if (failures >= goal.maxFailures) {
			save(ctx, { ...reviewed, status: "blocked", failures, reason: `not done after ${goal.maxFailures} tries in a row` });
			ctx.ui.notify(`Goal ${goal.name} paused (${failures}/${goal.maxFailures}). ${RESUME_HINT}\nLast reason: ${summary}`, "warning");
			return sendBack(`Goal ${goal.name} is blocked: it is still not done after ${goal.maxFailures} tries in a row.\nLast reason: ${summary}${details}\n\nStop working on the goal and report what blocks you, following the goal's Report section. ${REPORT_HINT}`);
		}
		save(ctx, { ...reviewed, failures });
		ctx.ui.notify(`Goal ${goal.name} is not done (failure ${failures} of ${goal.maxFailures}): ${summary}`, "warning");
		return sendBack(`Goal ${goal.name} is not done (failure ${failures} of ${goal.maxFailures} in a row).\nReason: ${summary}${details}\n\nKeep working until both the check script and the independent evaluator pass. Nobody will answer questions; follow the rules from the goal start.`);
	});

	pi.registerCommand("goal", {
		description: "Set up a goal with a fixed interview, then run until its check passes",
		getArgumentCompletions: (prefix) => {
			const [action = "", namePrefix, ...extra] = prefix.trimStart().split(/\s+/);
			if (extra.length > 0) return null;
			if (namePrefix === undefined) {
				const items = SUBCOMMANDS.filter((item) => item.startsWith(action)).map((item) => ({ value: item, label: item }));
				return items.length > 0 ? items : null;
			}
			if (action !== "start" || !existsSync(goalsDir(cwd))) return null;
			const names = readdirSync(goalsDir(cwd))
				.map((entry) => entry.endsWith(".md") ? entry.slice(0, -3) : existsSync(join(goalsDir(cwd), entry, "goal.md")) ? entry : "")
				.filter((name) => name && name.startsWith(namePrefix));
			const items = [...new Set(names)].sort().map((name) => ({ value: `start ${name}`, label: name }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			try {
				const command = parseCommand(args);
				if (command.kind === "status") return ctx.ui.notify(describe(ctx), "info");
				if (pending) return ctx.ui.notify(`Goal ${pending.label}. Please wait; no need to repeat the command.`, "info");
				if (command.kind === "stop") {
					if (state?.status !== "active" && state?.status !== "blocked") throw new Error("no active or blocked goal to stop");
					save(ctx, { ...state, status: "stopped", reason: "stopped by the user" });
					return ctx.ui.notify(`Goal ${state.name} stopped. /goal resume continues this run; /goal start ${state.name} begins a new one with a new Git baseline.`, "info");
				}
				if (command.kind === "start" || command.kind === "resume") {
					const same = command.kind === "start" && state?.name === command.name;
					if (same && state?.status === "active") return ctx.ui.notify(`goal ${state.name} is active. To continue after an interruption, run /goal resume.`, "info");
					pending = { label: `${command.kind === "start" ? command.name : state?.name ?? ""} · waiting for Pi` };
					showStatus(ctx);
					try {
						await ctx.waitForIdle();
						if (command.kind === "resume" || (same && state?.status === "blocked")) await resume(ctx);
						else await start(ctx, command.name);
					} finally {
						pending = undefined;
						showStatus(ctx);
					}
				} else {
					await ctx.waitForIdle();
					requireNoGoal();
					const { judgeModel: configured, judgeThinking } = readGoalConfig();
					if (configured) findEvaluator(ctx, configured);
					const models = configured ? [configured] : ctx.modelRegistry.getAvailable().filter(canReview).map((model) => `${model.provider}/${model.id}`);
					if (!models.length) throw new Error("No chat model is available for review. Log in to a provider with tool support.");
					const content = interview.replaceAll("{{task}}", command.task).replaceAll("{{dir}}", `${CONFIG_DIR_NAME}/goals`).replaceAll("{{configDir}}", CONFIG_DIR_NAME).replaceAll("{{judges}}", models.map((id) => `\`${id}\``).join(", ")).replaceAll("{{thinking}}", judgeThinking ?? "omit it to use the Pi default");
					if (state?.status === "complete") save(ctx, { ...state, dismissed: true });
					pi.sendMessage({ customType: "goal-interview", content, display: true }, { triggerTurn: true });
				}
				// Print and JSON modes exit when the handler returns, which would abort the run it started.
				if (!ctx.hasUI) await ctx.waitForIdle();
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}
