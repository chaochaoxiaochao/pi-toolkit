import { CONFIG_DIR_NAME, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { GOAL_NAME, parseGoalFile, type GoalFile } from "../src/goal-file.ts";

export const MAX_FAILURES = 3;
// A project gate such as a full test suite plus a first-time dependency install.
export const CHECK_TIMEOUT_MS = 30 * 60 * 1000;
const OUTPUT_TAIL_CHARS = 8000;
const STATE_ENTRY = "goal-state";
const STATUS_KEY = "goal";
const SUBCOMMANDS = ["start", "status", "resume", "stop"];
const WRITE_TOOLS = new Set(["write", "edit", "apply_patch", "multi_edit", "notebook_edit"]);
const USAGE = "usage: /goal <task> | start <name> | status | resume | stop";

type GoalStatus = "active" | "complete" | "blocked" | "stopped";

export interface GoalState {
	name: string;
	status: GoalStatus;
	check: string;
	failures: number;
	// Repository paths of the goal file and its protected files, with their SHA-256 at start.
	locked: Record<string, string>;
	reason?: string;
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

function repoPath(cwd: string, path: string): string {
	return relative(cwd, isAbsolute(path) ? path : resolve(cwd, path.replace(/^@/, ""))).split("\\").join("/");
}

function fingerprint(cwd: string, path: string): string {
	try {
		return createHash("sha256").update(readFileSync(resolve(cwd, path))).digest("hex");
	} catch {
		return "missing";
	}
}

function patchPaths(patch: string): string[] {
	return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)].map((m) => (m[1] ?? m[2]).trim());
}

function bashWrites(command: string, path: string): boolean {
	const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(>>?|\\btee\\b|\\bsed\\s+-i|\\bmv\\b|\\bcp\\b|\\brm\\b|\\bchmod\\b|\\bln\\b|\\btruncate\\b)[^;&|]*${escaped}`).test(command);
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
		const hit = paths.map((path) => repoPath(cwd, path)).find((path) => locked.includes(path));
		if (hit) return hit;
	}
	if (typeof input.command === "string") return locked.find((path) => bashWrites(input.command as string, path));
	return undefined;
}

function tail(text: string): string {
	return text.length > OUTPUT_TAIL_CHARS ? `…${text.slice(-OUTPUT_TAIL_CHARS)}` : text;
}

function startMessage(name: string, goal: GoalFile, locked: string[]): string {
	return [
		`[Goal: ${name}] Work on the goal below until its check passes. Each time you stop, Pi runs \`${goal.check}\` and sends you back while it fails, at most ${MAX_FAILURES} times in a row.`,
		`- ${locked.join(", ")} decide whether the goal is done and are locked while it runs. If the check or the goal is wrong, stop and say so instead of working around it.`,
		`- Publishing and releasing are ${goal.publish === "allowed" ? "allowed" : "not allowed"}.`,
		"- Do not stop to ask what the goal already answers. Where it is ambiguous, choose a defensible reading, continue, and list it in your report.",
		"",
		goal.body,
	].join("\n");
}

export default function (pi: ExtensionAPI) {
	const interview = readFileSync(new URL("../prompts/interview.md", import.meta.url), "utf8");
	let state: GoalState | undefined;
	let cwd = process.cwd();

	const showStatus = (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		const text = state?.status === "active" ? `🎯 ${state.name} · check failures ${state.failures}/${MAX_FAILURES}`
			: state?.status === "blocked" ? `🎯 ${state.name} blocked`
			: undefined;
		ctx.ui.setStatus(STATUS_KEY, text);
	};

	const save = (ctx: ExtensionContext, next: GoalState) => {
		state = next;
		pi.appendEntry(STATE_ENTRY, next);
		showStatus(ctx);
	};

	const restore = (ctx: ExtensionContext) => {
		cwd = ctx.cwd;
		state = undefined;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === STATE_ENTRY) state = entry.data as GoalState;
		}
		showStatus(ctx);
	};

	const readGoal = (ctx: ExtensionContext, name: string): { goal: GoalFile; locked: Record<string, string> } => {
		if (!GOAL_NAME.test(name)) throw new Error(`goal names use lowercase letters, digits and hyphens: ${name}`);
		const file = repoPath(ctx.cwd, join(goalsDir(ctx.cwd), `${name}.md`));
		if (!existsSync(resolve(ctx.cwd, file))) throw new Error(`${file} does not exist; run /goal <task> to write it`);
		let goal: GoalFile;
		try {
			goal = parseGoalFile(readFileSync(resolve(ctx.cwd, file), "utf8"));
		} catch (error) {
			throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
		}
		const locked: Record<string, string> = {};
		for (const path of [file, ...goal.protect.map((item) => repoPath(ctx.cwd, item))]) {
			locked[path] = fingerprint(ctx.cwd, path);
			if (locked[path] === "missing") throw new Error(`${file}: protected path ${path} does not exist`);
		}
		return { goal, locked };
	};

	const runCheck = (ctx: ExtensionContext, check: string) => pi.exec("bash", ["-c", check], { cwd: ctx.cwd, timeout: CHECK_TIMEOUT_MS });

	const requireNoGoal = () => {
		if (state?.status === "active" || state?.status === "blocked") {
			throw new Error(`goal ${state.name} is ${state.status}; run /goal stop first`);
		}
	};

	const describe = (): string => {
		if (!state) return "No goal in this session. Run /goal <task> to set one up.";
		const lines = [`Goal ${state.name}: ${state.status}`, `check: ${state.check}`];
		if (state.status === "active") lines.push(`check failures in a row: ${state.failures}/${MAX_FAILURES}`);
		if (state.reason) lines.push(`reason: ${state.reason}`);
		return lines.join("\n");
	};

	const start = async (ctx: ExtensionContext, name: string) => {
		requireNoGoal();
		const { goal, locked } = readGoal(ctx, name);
		ctx.ui.notify(`Running the check once; it must fail before goal ${name} starts.`, "info");
		const result = await runCheck(ctx, goal.check);
		if (result.killed) throw new Error(`the check did not finish within ${CHECK_TIMEOUT_MS / 60000} minutes; fix it before starting`);
		if (result.code === 0) throw new Error("the check already passes, so it does not test the goal; fix the acceptance test first");
		save(ctx, { name, status: "active", check: goal.check, failures: 0, locked });
		pi.sendMessage({ customType: "goal-start", content: startMessage(name, goal, Object.keys(locked)), display: true }, { triggerTurn: true });
	};

	const resume = (ctx: ExtensionContext) => {
		if (state?.status !== "blocked") throw new Error("no blocked goal to resume");
		const { goal, locked } = readGoal(ctx, state.name);
		save(ctx, { name: state.name, status: "active", check: goal.check, failures: 0, locked });
		pi.sendMessage({ customType: "goal-start", content: startMessage(state.name, goal, Object.keys(locked)), display: true }, { triggerTurn: true });
	};

	pi.on("session_start", async (_event, ctx) => restore(ctx));
	pi.on("session_tree", async (_event, ctx) => restore(ctx));

	pi.on("tool_call", async (event, ctx) => {
		if (state?.status !== "active") return;
		const hit = lockedWrite(event.toolName, event.input as Record<string, unknown>, ctx.cwd, Object.keys(state.locked));
		if (hit) return { block: true, reason: `goal: ${hit} decides whether goal ${state.name} is done and is locked while it runs; if it is wrong, stop and tell the user` };
	});

	pi.on("agent_before_settle", async (event, ctx) => {
		if (state?.status !== "active") return;
		const goal = state;
		const sendBack = (content: string) => ({
			entries: [...event.entries, { type: "custom_message" as const, customType: "goal-check", content, display: true }],
			continue: true,
		});

		const changed = Object.entries(goal.locked).find(([path, hash]) => fingerprint(ctx.cwd, path) !== hash)?.[0];
		if (changed) {
			save(ctx, { ...goal, status: "blocked", reason: `${changed} changed during the run` });
			ctx.ui.notify(`Goal ${goal.name} is blocked: ${changed} changed during the run.`, "error");
			return sendBack(`Goal ${goal.name} is blocked: ${changed} changed during the run, and it decides whether the goal is done. Stop working on the goal and report what changed it and why, following the goal's Report section.`);
		}

		const result = await runCheck(ctx, goal.check);
		if (result.code === 0) {
			save(ctx, { ...goal, status: "complete" });
			ctx.ui.notify(`Goal ${goal.name} is complete: the check passed.`, "info");
			return;
		}

		const failures = goal.failures + 1;
		const outcome = result.killed ? `did not finish within ${CHECK_TIMEOUT_MS / 60000} minutes` : `exited ${result.code}`;
		const output = tail(`${result.stdout}\n${result.stderr}`.trim());
		if (failures >= MAX_FAILURES) {
			save(ctx, { ...goal, status: "blocked", failures, reason: `the check failed ${MAX_FAILURES} times in a row` });
			ctx.ui.notify(`Goal ${goal.name} is blocked: the check failed ${MAX_FAILURES} times in a row. Fix the cause, then run /goal resume.`, "warning");
			return sendBack(`Goal ${goal.name} is blocked: the check \`${goal.check}\` failed ${MAX_FAILURES} times in a row; the last run ${outcome}. Stop working on the goal and report what blocks you, following the goal's Report section.\n\n${output}`);
		}
		save(ctx, { ...goal, failures });
		return sendBack(`Goal ${goal.name} is not done: the check \`${goal.check}\` ${outcome} (failure ${failures} of ${MAX_FAILURES} in a row). Keep working until it passes. If the check or the goal is wrong, or something outside your reach blocks you, stop and say so instead of working around it.\n\n${output}`);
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
			const items = readdirSync(goalsDir(cwd))
				.filter((file) => file.endsWith(".md") && file.startsWith(namePrefix))
				.map((file) => file.slice(0, -3))
				.map((name) => ({ value: `start ${name}`, label: name }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			try {
				const command = parseCommand(args);
				if (command.kind === "status") return ctx.ui.notify(describe(), "info");
				if (command.kind === "stop") {
					if (state?.status !== "active" && state?.status !== "blocked") throw new Error("no active or blocked goal to stop");
					save(ctx, { ...state, status: "stopped", reason: "stopped by the user" });
					return ctx.ui.notify(`Goal ${state.name} stopped.`, "info");
				}
				await ctx.waitForIdle();
				if (command.kind === "start" || command.kind === "resume") {
					if (command.kind === "start") await start(ctx, command.name);
					else resume(ctx);
					// Print and JSON modes exit when the handler returns, which would abort the goal run.
					if (!ctx.hasUI) await ctx.waitForIdle();
					return;
				}
				requireNoGoal();
				const content = interview.replaceAll("{{task}}", command.task).replaceAll("{{dir}}", `${CONFIG_DIR_NAME}/goals`);
				pi.sendMessage({ customType: "goal-interview", content, display: true }, { triggerTurn: true });
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}
