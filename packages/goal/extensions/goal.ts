import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { GOAL_NAME, isProbability, parseGoalFile, type GoalFile } from "../src/goal-file.ts";
import { classifierQuestions, classifierVerdict, collectEvidence, DEFAULT_PASS_PROBABILITY, rubricItems, type EvidenceRepo } from "../src/judge.ts";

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
	judge: string;
	judgeModel: string;
	// Probability each rubric item needs; older sessions saved none.
	passProbability?: number;
	// Commit each listed repository started from, keyed by its path from the goal root; the judge sees every change since.
	bases: Record<string, string>;
	// Goals started before `repos` existed saved only the root repository's commit.
	base?: string;
	failures: number;
	maxFailures: number;
	// Paths of the goal file or goal directory and the protected paths, with their SHA-256 at start.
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

interface GoalConfig {
	// A provider can list decision models the account cannot call, so the user names the one that works.
	judgeModel?: string;
	passProbability?: number;
}

export function readGoalConfig(): GoalConfig {
	const file = join(getAgentDir(), "goal.json");
	if (!existsSync(file)) return {};
	let config: { judgeModel?: unknown; passProbability?: unknown };
	try {
		config = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${file} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
	}
	const { judgeModel, passProbability } = config;
	if (judgeModel !== undefined && (typeof judgeModel !== "string" || !/^[^/\s]+\/\S+$/.test(judgeModel))) throw new Error(`${file}: judgeModel must be \`provider/model\` of a decision model`);
	if (passProbability !== undefined && !isProbability(passProbability)) throw new Error(`${file}: passProbability must be a number above 0 and at most 1`);
	return { judgeModel: judgeModel as string | undefined, passProbability: passProbability as number | undefined };
}

function repoPath(cwd: string, path: string): string {
	return relative(cwd, isAbsolute(path) ? path : resolve(cwd, path.replace(/^@/, ""))).split("\\").join("/");
}

// A directory hashes its file names and contents, so adding, removing or changing a file inside changes it.
function fingerprint(cwd: string, path: string): string {
	try {
		const full = resolve(cwd, path);
		if (!statSync(full).isDirectory()) return createHash("sha256").update(readFileSync(full)).digest("hex");
		const hash = createHash("sha256");
		const add = (dir: string, rel: string) => {
			for (const entry of readdirSync(dir).sort()) {
				const file = join(dir, entry);
				if (statSync(file).isDirectory()) add(file, `${rel}${entry}/`);
				else hash.update(`${rel}${entry}\0`).update(readFileSync(file)).update("\0");
			}
		};
		add(full, "");
		return hash.digest("hex");
	} catch {
		return "missing";
	}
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

function tail(text: string): string {
	return text.length > OUTPUT_TAIL_CHARS ? `…${text.slice(-OUTPUT_TAIL_CHARS)}` : text;
}

function startMessage(name: string, goal: GoalFile, locked: string[], repos: string[]): string {
	return [
		`[Goal: ${name}] Work on the goal below until it is done. Each time you stop, Pi runs \`${goal.check}\`, then a separate decision model judges the change against the rubric below, and sends you back while either fails, at most ${goal.maxFailures} times in a row.`,
		`- ${locked.join(", ")} decide whether the goal is done and are locked while it runs. If the check or the goal is wrong, stop and say so instead of working around it.`,
		`- The judge sees only changes in these Git repositories: ${repos.join(", ")}. Work outside them does not count.`,
		`- Publishing and releasing are ${goal.publish === "allowed" ? "allowed" : "not allowed"}.`,
		"- Nobody will answer questions while the goal runs. Where the goal is ambiguous, choose the reading it supports best, continue, and list that choice in your report.",
		"- If the next step needs something the goal does not allow (Off limits, publishing), do not do it; stop and say so in your report.",
		"", "## Judge rubric", goal.judge,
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
		const text = state?.status === "active" ? `🎯 ${state.name} · failures ${state.failures}/${state.maxFailures}`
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
		if (state && !state.bases) state = { ...state, bases: state.base ? { ".": state.base } : {} };
		showStatus(ctx);
	};

	// A goal is `<name>/goal.md` with its acceptance files beside it, or a lone `<name>.md` from 0.1.0.
	// The whole goal directory is locked, so its acceptance files need no `protect` entry.
	const readGoal = (ctx: ExtensionContext, name: string): { goal: GoalFile; locked: Record<string, string> } => {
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
		return { goal, locked };
	};

	const runCheck = (ctx: ExtensionContext, check: string) => pi.exec("bash", ["-c", check], { cwd: ctx.cwd, timeout: CHECK_TIMEOUT_MS });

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
			if (!top) throw new Error(`repos: ${repo} is not a Git repository; the judge needs one to see what changed`);
			const head = await git(top, "rev-parse", "HEAD");
			if (!head) throw new Error(`repos: ${repo} has no commit yet; commit once so the judge can see what changed`);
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

	type JudgeOutcome = { kind: "verdict"; pass: boolean; reason: string } | { kind: "aborted" } | { kind: "broken"; reason: string };

	const availableClassifiers = async (ctx: ExtensionContext) =>
		(await ctx.modelRegistry.getAvailableOfType("classifier")).map((model) => `${model.provider}/${model.id}`);

	const findClassifier = async (ctx: ExtensionContext, judgeModel: string) => {
		const [provider = "", ...rest] = judgeModel.split("/");
		const model = ctx.modelRegistry.findOfType("classifier", provider, rest.join("/"));
		if (model) return model;
		const available = await availableClassifiers(ctx);
		throw new Error(`judge model ${judgeModel} is not a known decision model; available: ${available.join(", ") || "none"}`);
	};

	// A decision model answers typed questions instead of chatting: one yes/no question per rubric item.
	const askJudge = async (ctx: ExtensionContext, judgeModel: string, rubric: string, evidence: string, passProbability?: number): Promise<JudgeOutcome> => {
		const items = rubricItems(rubric);
		const result = await ctx.modelRegistry.classify(await findClassifier(ctx, judgeModel), { state: { rubric_items: items, evidence }, questions: classifierQuestions(items) }, { signal: ctx.signal });
		if (result.stopReason === "aborted") return { kind: "aborted" };
		if (result.stopReason === "error") return { kind: "broken", reason: `the judge model call failed: ${result.errorMessage ?? "unknown error"}` };
		return { kind: "verdict", ...classifierVerdict(items, result.answers, passProbability) };
	};

	// Missing credentials show up before a long run, not after the first check passes.
	const probeJudge = async (ctx: ExtensionContext, goal: GoalFile) => {
		const outcome = await askJudge(ctx, goal.judgeModel, "The evidence says OK.", "OK");
		if (outcome.kind === "broken") throw new Error(`the judge model cannot be used: ${outcome.reason.replace(/^the judge model call failed: /, "")}; log in to its provider or set judge_model to another decision model`);
	};

	// A separate model call with a fresh context: it sees the rubric and the changes, not the working model's claims.
	// `broken` means the judge itself could not run, which the working model cannot fix.
	const runJudge = async (ctx: ExtensionContext, goal: GoalState): Promise<JudgeOutcome> => {
		try {
			const root = realpathSync(ctx.cwd);
			const repos: EvidenceRepo[] = Object.entries(goal.bases).map(([label, base]) => ({ dir: resolve(root, label), label, base }));
			const evidence = await collectEvidence((command, args, dir) => pi.exec(command, args, { cwd: dir }), repos);
			return await askJudge(ctx, goal.judgeModel, goal.judge, evidence, goal.passProbability);
		} catch (error) {
			return { kind: "broken", reason: `the judge model could not run: ${error instanceof Error ? error.message : String(error)}` };
		}
	};

	const requireNoGoal = () => {
		if (state?.status === "active" || state?.status === "blocked") {
			throw new Error(`goal ${state.name} is ${state.status}; run /goal stop first`);
		}
	};

	const describe = (): string => {
		if (!state) return "No goal in this session. Run /goal <task> to set one up.";
		const lines = [`Goal ${state.name}: ${state.status}`, `check: ${state.check}`, `repos: ${Object.keys(state.bases).join(", ")}`];
		lines.push(`judge: ${state.judgeModel}, each rubric item needs p >= ${state.passProbability ?? DEFAULT_PASS_PROBABILITY}`);
		if (state.status === "active") lines.push(`failures in a row: ${state.failures}/${state.maxFailures}`);
		if (state.reason) lines.push(`reason: ${state.reason}`);
		return lines.join("\n");
	};

	const activate = (ctx: ExtensionContext, name: string, goal: GoalFile, locked: Record<string, string>, bases: Record<string, string>) => {
		save(ctx, { name, status: "active", check: goal.check, judge: goal.judge, judgeModel: goal.judgeModel, passProbability: goal.passProbability ?? readGoalConfig().passProbability ?? DEFAULT_PASS_PROBABILITY, bases, failures: 0, maxFailures: goal.maxFailures, locked });
		pi.sendMessage({ customType: "goal-start", content: startMessage(name, goal, Object.keys(locked), Object.keys(bases)), display: true }, { triggerTurn: true });
	};

	const start = async (ctx: ExtensionContext, name: string) => {
		requireNoGoal();
		const { goal, locked } = readGoal(ctx, name);
		const bases = await headCommits(ctx, goal.repos);
		await warnUncommittable(ctx, Object.keys(locked));
		ctx.ui.notify(`Running the check once; it must fail before goal ${name} starts.`, "info");
		const result = await runCheck(ctx, goal.check);
		if (result.killed) throw new Error(`the check did not finish within ${CHECK_TIMEOUT_MS / 60000} minutes; fix it before starting`);
		if (result.code === 0) throw new Error("the check already passes, so it does not test the goal; fix the acceptance test first");
		await probeJudge(ctx, goal);
		activate(ctx, name, goal, locked, bases);
	};

	// An active goal (after a failed model call, Escape, or session reload) continues with its current count and locks.
	// A blocked goal reloads the goal file, keeps existing repo start commits, adds new repos at HEAD, and resets failures.
	const resume = async (ctx: ExtensionContext) => {
		if (state?.status !== "active" && state?.status !== "blocked") throw new Error("no active or blocked goal to resume");
		if (state.status === "active") {
			pi.sendMessage({ customType: "goal-resume", content: `[Goal: ${state.name}] Continue working on the goal until both the check script and the judge model pass. Follow the rules from the goal start.`, display: true }, { triggerTurn: true });
			return;
		}
		const { goal, locked } = readGoal(ctx, state.name);
		const current = await headCommits(ctx, goal.repos);
		const bases = Object.fromEntries(Object.entries(current).map(([label, head]) => [label, state!.bases[label] ?? head]));
		await probeJudge(ctx, goal);
		activate(ctx, state.name, goal, locked, bases);
	};

	const blockForTamper = (ctx: ExtensionContext, goal: GoalState, changed: string) => {
		save(ctx, { ...goal, status: "blocked", reason: `${changed} changed during the run` });
		ctx.ui.notify(`Goal ${goal.name} is blocked: ${changed} changed during the run.`, "error");
		return `Goal ${goal.name} is blocked: ${changed} changed during the run, and it decides whether the goal is done. Stop working on the goal and report what changed it and why, following the goal's Report section.`;
	};

	pi.on("session_start", async (_event, ctx) => restore(ctx));
	pi.on("session_tree", async (_event, ctx) => restore(ctx));

	pi.on("tool_call", async (event, ctx) => {
		if (state?.status !== "active") return;
		const hit = lockedWrite(event.toolName, event.input as Record<string, unknown>, ctx.cwd, Object.keys(state.locked));
		if (hit) return { block: true, reason: `goal: ${hit} decides whether goal ${state.name} is done and is locked while it runs; if it is wrong, stop and tell the user` };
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
		const sendBack = (content: string) => ({
			entries: [...event.entries, { type: "custom_message" as const, customType: "goal-check", content, display: true }],
			continue: true,
		});

		const changed = changedLock(ctx.cwd, goal);
		if (changed) return sendBack(blockForTamper(ctx, goal, changed));

		const result = await runCheck(ctx, goal.check);
		let failure: string;
		if (result.code !== 0) {
			const outcome = result.killed ? `did not finish within ${CHECK_TIMEOUT_MS / 60000} minutes` : `exited ${result.code}`;
			failure = `the check script failed: \`${goal.check}\` ${outcome}.`;
			failure += `\n\n${tail(`${result.stdout}\n${result.stderr}`.trim())}`;
		} else {
			const verdict = await runJudge(ctx, goal);
			if (verdict.kind === "aborted") return;
			if (verdict.kind === "broken") {
				save(ctx, { ...goal, status: "blocked", reason: verdict.reason });
				ctx.ui.notify(`Goal ${goal.name} is blocked: ${verdict.reason}`, "error");
				return sendBack(`Goal ${goal.name} is blocked.\nReason: the check script passed, but ${verdict.reason}.\n\nThis is outside your reach; stop working on the goal and report, following the goal's Report section.`);
			}
			if (verdict.pass) failure = "";
			else failure = `the check script passed, but the judge model rejected the change against the rubric.\n\n${verdict.reason}`;
		}

		if (!failure) {
			save(ctx, { ...goal, status: "complete" });
			ctx.ui.notify(`Goal ${goal.name} is complete: the check and the judge passed.`, "info");
			return;
		}

		const failures = goal.failures + 1;
		const [summary, ...detail] = failure.split("\n\n");
		const details = detail.length ? `\n\n${detail.join("\n\n")}` : "";
		if (failures >= goal.maxFailures) {
			save(ctx, { ...goal, status: "blocked", failures, reason: `not done after ${goal.maxFailures} tries in a row` });
			ctx.ui.notify(`Goal ${goal.name} is blocked: not done after ${goal.maxFailures} tries in a row. Last reason: ${summary} Fix the cause, then run /goal resume.`, "warning");
			return sendBack(`Goal ${goal.name} is blocked: it is still not done after ${goal.maxFailures} tries in a row.\nLast reason: ${summary}${details}\n\nStop working on the goal and report what blocks you, following the goal's Report section.`);
		}
		save(ctx, { ...goal, failures });
		ctx.ui.notify(`Goal ${goal.name} is not done (failure ${failures} of ${goal.maxFailures}): ${summary}`, "warning");
		return sendBack(`Goal ${goal.name} is not done (failure ${failures} of ${goal.maxFailures} in a row).\nReason: ${summary}${details}\n\nKeep working until both the check script and the judge model pass. Nobody will answer questions; follow the rules from the goal start. If the check, the rubric or the goal is wrong, or something outside your reach blocks you, stop and say so instead of working around it.`);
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
				if (command.kind === "status") return ctx.ui.notify(describe(), "info");
				if (command.kind === "stop") {
					if (state?.status !== "active" && state?.status !== "blocked") throw new Error("no active or blocked goal to stop");
					save(ctx, { ...state, status: "stopped", reason: "stopped by the user" });
					return ctx.ui.notify(`Goal ${state.name} stopped.`, "info");
				}
				await ctx.waitForIdle();
				if (command.kind === "start") await start(ctx, command.name);
				else if (command.kind === "resume") await resume(ctx);
				else {
					requireNoGoal();
					const configured = readGoalConfig().judgeModel;
					if (configured) await findClassifier(ctx, configured);
					const classifiers = configured ? [configured] : await availableClassifiers(ctx);
					if (classifiers.length === 0) throw new Error(`a goal needs a decision (classifier) model to judge it, and none has working credentials; log in to a provider that offers one (Pi docs: models.md, Use decision models), then name it in ${join(getAgentDir(), "goal.json")}`);
					const content = interview.replaceAll("{{task}}", command.task).replaceAll("{{dir}}", `${CONFIG_DIR_NAME}/goals`).replaceAll("{{configDir}}", CONFIG_DIR_NAME).replaceAll("{{checkMinutes}}", String(CHECK_TIMEOUT_MS / 60000)).replaceAll("{{classifiers}}", classifiers.map((id) => `\`${id}\``).join(", "));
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
