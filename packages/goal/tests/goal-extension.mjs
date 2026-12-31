import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { bindSessionJobRuntime } from "@maxiaochao/pi-toolkit-core/session-jobs";
import registerGoal, { parseCommand } from "../extensions/goal.ts";
import { runCheck } from "../src/check-runner.ts";

const MAX_FAILURES = 3;

const project = mkdtempSync(join(tmpdir(), "pi-goal-"));
const defaultAgentDir = join(project, "default-agent");
mkdirSync(defaultAgentDir);
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = defaultAgentDir;
const goalsDir = join(project, CONFIG_DIR_NAME, "goals");
const goalFile = `${CONFIG_DIR_NAME}/goals/demo.md`;
const acceptance = "tests/acceptance/demo.sh";
mkdirSync(goalsDir, { recursive: true });
mkdirSync(join(project, "tests/acceptance"), { recursive: true });
const checkScript = "test -f done.txt || { echo 'done.txt is missing'; exit 1; }\n";
writeFileSync(join(project, acceptance), checkScript);
const goalText = `---
check: bash ${acceptance}
publish: forbidden
protect:
  - ${acceptance}
judge: |
  - README.md has a usage example.
  - README.md names the output.
judge_model: test/judge-1
---
## Objective
Create done.txt.

## Done
- done.txt exists

## Off limits
Nothing else.

## Report
Commits and exit codes.
`;
writeFileSync(join(goalsDir, "demo.md"), goalText);
const git = (...args) => assert.equal(spawnSync("git", args, { cwd: project }).status, 0, `git ${args.join(" ")}`);
writeFileSync(join(goalsDir, "broken.md"), "---\ncheck: true\npublish: allowed\n---\n## Objective\nx\n");
git("init", "-q");
git("add", "-A");
git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
const markDone = () => writeFileSync(join(project, "done.txt"), "");
const markUndone = () => rmSync(join(project, "done.txt"), { force: true });

const handlers = new Map();
const commands = new Map();
const messages = [];
const branch = [];
const notifications = [];
const statuses = new Map();
const widgets = new Map();
const renderers = new Map();
const plainTheme = { fg: (_color, text) => text, bold: (text) => text };
const seenStatuses = [];
const seenWidgets = [];
const pi = {
	on(name, handler) { handlers.set(name, handler); },
	registerCommand(name, definition) { commands.set(name, definition); },
	registerMessageRenderer(customType, renderer) { renderers.set(customType, renderer); },
	registerTool(definition) { throw new Error(`unexpected tool ${definition.name}`); },
	appendEntry(customType, data) { branch.push({ type: "custom", customType, data: structuredClone(data) }); },
	sendMessage(message, options) { messages.push({ message, options }); },
	async exec(command, args, options) {
		assert.notEqual(command, "bash", "the check streams to its log instead of pi.exec");
		const result = spawnSync(command, args, { cwd: options.cwd, encoding: "utf8" });
		return { code: result.status, stdout: result.stdout, stderr: result.stderr, killed: false };
	},
};
const judgeModel = { provider: "test", id: "judge-1" };
const knownModels = { "test/judge-1": judgeModel };
const reviews = [];
const replies = [];
const ctx = {
	cwd: project,
	hasUI: true,
	modelRegistry: {
		getAvailable() { return Object.values(knownModels); },
		find(provider, id) { return knownModels[`${provider}/${id}`]; },
	},
	ui: {
		theme: plainTheme,
		notify(message, level) { notifications.push({ message, level }); },
		setStatus(key, value) {
			if (value === undefined) statuses.delete(key); else statuses.set(key, value);
			if (value?.includes("running check") && !seenStatuses.includes(value)) seenStatuses.push(value);
		},
		setWidget(key, value, options) {
			if (value === undefined) widgets.delete(key);
			else {
				widgets.set(key, { value, options });
				if (key === "goal-log") seenWidgets.push({ value, options });
			}
		},
	},
	sessionManager: { getBranch: () => branch, getSessionId: () => `goal-test-${process.pid}` },
	async waitForIdle() {},
};
const lastNotice = () => notifications.at(-1);
// Completion settles without another turn, leaving a verdict message below the worker's last reply.
const assertComplete = (result, name) => {
	assert.equal(result.continue, undefined, "a complete goal lets Pi settle");
	const done = result.entries.at(-1);
	assert.equal(done.customType, "goal-complete");
	assert.equal(done.display, true);
	assert.match(done.content, new RegExp(`^✅ Goal ${name} is complete\nCheck: Pi ran \`[^\n]+\` after the last assistant reply above: exit 0, passed\. Any earlier statement that the check had not passed is out of date\.\nIndependent evaluator: complete: Independent review\nLogs: [^\n]+check\.log · [^\n]+review\.log$`));
	assert.equal(renderers.get("goal-complete")(done, { outputPad: 1 }, plainTheme).text, done.content);
};

registerGoal(pi, async (ctx, name, prompt, passed, thinking, fixable, log) => {
	reviews.push({ name, prompt, passed, thinking, fixable, log });
	seenStatuses.push(statuses.get("goal"));
	const reply = replies.shift();
	if (reply instanceof Error) throw reply;
	if (reply === "abort") {
		ctx.signal = AbortSignal.abort();
		throw ctx.signal.reason;
	}
	if (typeof reply === "object") {
		writeFileSync(join(fixable, "check.sh"), reply.check);
		return { decision: reply.decision ?? "fix_verify", summary: "check.sh looked for the wrong file", evidence: ["check.sh"] };
	}
	return { decision: reply ?? (passed ? "complete" : "continue"), summary: "Independent review", evidence: ["README.md names the output."] };
});
const goal = commands.get("goal");
const run = (args) => goal.handler(args, ctx);
const settle = (entries = [{ type: "custom_message", customType: "other", content: "keep me", display: false }], outcome = "completed", extra = {}) => handlers.get("agent_before_settle")({ entries, outcome, ...extra }, ctx);
const toolCall = (toolName, input) => handlers.get("tool_call")({ toolName, input }, ctx);

try {
	{
		const log = join(mkdtempSync(join(tmpdir(), "pi-goal-runner-")), "nested", "check.log");
		const started = Date.now();
		const running = runCheck("echo first; sleep 30 & sleep 30", tmpdir(), log, AbortSignal.timeout(1500));
		await new Promise((resolve) => setTimeout(resolve, 700));
		assert.match(readFileSync(log, "utf8"), /first\n/, "output reaches the log while the check runs");
		const stopped = await running;
		assert.equal(stopped.status, "aborted");
		assert.notEqual(stopped.code, 0, "a killed check never reads as success");
		assert.ok(Date.now() - started < 6000, "aborting kills the whole process group, background jobs included");
		const timedOut = await runCheck("echo 'device: 1s' >&2; exit 124", tmpdir(), log);
		assert.equal(timedOut.status, "timed_out");
		assert.match(readFileSync(log, "utf8"), /# exit 124: timed_out/);
		assert.equal((await runCheck("echo timeout; exit 1", tmpdir(), log)).status, "failed");
		rmSync(dirname(dirname(log)), { recursive: true, force: true });
	}

	assert.deepEqual(parseCommand("start a b"), { kind: "interview", task: "start a b" }, "start with more than one word is a task");
	assert.deepEqual(parseCommand("  stop  "), { kind: "stop" });
	assert.throws(() => parseCommand("start"), /usage/);

	await handlers.get("session_start")({ reason: "startup" }, ctx);
	assert.deepEqual(goal.getArgumentCompletions("").map((item) => item.value), ["start", "status", "resume", "stop"]);
	assert.deepEqual(goal.getArgumentCompletions("st").map((item) => item.value), ["start", "status", "stop"]);
	assert.deepEqual(goal.getArgumentCompletions("start d").map((item) => item.value), ["start demo"]);
	assert.equal(goal.getArgumentCompletions("stop x"), null);

	await run("");
	assert.match(lastNotice().message, /No goal in this session/);
	assert.equal(await settle(), undefined, "without a goal, settling is untouched");
	assert.equal(await toolCall("write", { path: goalFile, content: "x" }), undefined, "without a goal, the interview may write the goal file");

	delete knownModels["test/judge-1"];
	await run("把 X 改成 Y");
	assert.match(lastNotice().message, /No chat model is available for review/);
	assert.equal(messages.length, 0, "without an evaluator model the interview does not start");
	knownModels["test/judge-1"] = judgeModel;

	await run("把 X 改成 Y");
	assert.equal(messages.length, 1);
	assert.equal(messages[0].message.customType, "goal-interview");
	assert.deepEqual(messages[0].options, { triggerTurn: true });
	assert.match(messages[0].message.content, /> 把 X 改成 Y/);
	assert.match(messages[0].message.content, new RegExp(`${CONFIG_DIR_NAME}/goals/<name>/goal\\.md`));
	assert.match(messages[0].message.content, /from the goal root; it must `cd` into a repository itself/);
	assert.match(messages[0].message.content, /set a justified timeout.*exit 124/);
	assert.match(messages[0].message.content, /check: bash "\$GOAL_DIR\/check\.sh"/);
	assert.match(messages[0].message.content, /ignore the directory's contents \(`\.pi\/\*`\)/);
	assert.match(messages[0].message.content, /Ask exactly these five questions/);
	assert.match(messages[0].message.content, /1\. \*\*Objective\.\*\*.*time target for the run.*never put it in the check or the judge rubric/, "the objective carries a time target that is not an acceptance item");
	assert.match(messages[0].message.content, /these reviewers: `test\/judge-1`, and its thinking level \(omit it to use the Pi default\)\./, "the interview offers the reviewers that can run, not a fixed one");
	assert.doesNotMatch(messages[0].message.content, /\{\{/);

	const agentDir = join(project, "agent");
	mkdirSync(agentDir);
	process.env.PI_CODING_AGENT_DIR = agentDir;
	try {
		knownModels["test/judge-2"] = { provider: "test", id: "judge-2" };
		knownModels["my-agy/gemini"] = { provider: "my-agy", id: "gemini", api: "pi-acp" };
		await run("task with two reviewers");
		assert.match(messages.at(-1).message.content, /these reviewers: `test\/judge-1`, `test\/judge-2`, and its thinking/, "without goal.json every available evaluator model is offered");
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "test/judge-2", judgeThinking: "high" }));
		await run("task with a configured judge");
		assert.match(messages.at(-1).message.content, /these reviewers: `test\/judge-2`, and its thinking level \(high\)\./, "goal.json names the only judge offered and its thinking level");
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "test/judge-2", judgeThinking: "huge" }));
		await run("task with a wrong thinking level");
		assert.match(lastNotice().message, /goal\.json: judgeThinking must be one of: off, minimal, low, medium, high, xhigh, max/);
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "test/missing" }));
		const before = messages.length;
		await run("task with a wrong judge");
		assert.match(lastNotice().message, /Evaluator test\/missing is unavailable/);
		// ACP models are recognized by API, whatever the provider is called.
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "my-agy/gemini" }));
		await run("task with an ACP judge");
		assert.match(lastNotice().message, /Evaluator my-agy\/gemini is not supported: ACP \(AGY\) models cannot run Goal reviews/);
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "judge-2" }));
		await run("task with a malformed judge");
		assert.match(lastNotice().message, /goal\.json: judgeModel must be `provider\/model`/);
		writeFileSync(join(agentDir, "goal.json"), "{");
		await run("task with broken json");
		assert.match(lastNotice().message, /goal\.json is not valid JSON/);
		assert.equal(messages.length, before, "a bad goal.json stops the interview");
	} finally {
		process.env.PI_CODING_AGENT_DIR = defaultAgentDir;
		delete knownModels["test/judge-2"];
		delete knownModels["my-agy/gemini"];
	}

	await run("start missing");
	assert.match(lastNotice().message, /missing\/goal\.md does not exist/);
	await run("start Bad_Name");
	assert.match(lastNotice().message, /lowercase letters, digits and hyphens/);
	await run("start broken");
	assert.match(lastNotice().message, /broken\.md: .*`## Done` is missing.*`## Report` is missing/);

	markDone();
	await run("start demo");
	assert.match(lastNotice().message, /the check already passes/);
	assert.equal(branch.length, 0, "a goal whose check already passes never starts");

	markUndone();
	seenWidgets.length = 0;
	const startRun = run("start demo");
	await run("start demo");
	assert.match(lastNotice().message, /no need to repeat/);
	await startRun;
	assert.match(lastNotice().message, /Goal demo started/);
	assert.equal(seenWidgets.length, 1, "the initial check shows the tail widget while running");
	assert.equal(seenWidgets[0].options?.placement, "belowEditor");
	assert.match(seenWidgets[0].value[0], /^tail -f .*check\.log$/);
	assert.equal(widgets.has("goal-log"), false, "the tail widget clears once the initial check ends");
	assert.equal(notifications.some(({ message }) => message.includes("must fail before")), false);
	assert.equal(branch.at(-1).data.status, "active");
	assert.deepEqual(Object.keys(branch.at(-1).data.locked), [goalFile, acceptance]);
	assert.equal(statuses.get("goal"), `🎯 demo · failures 0/${MAX_FAILURES}`);
	const started = messages.at(-1);
	assert.equal(started.message.customType, "goal-start");
	assert.equal(started.message.display, false, "send the full instructions to the worker, not the terminal");
	assert.deepEqual(started.options, { triggerTurn: true });
	assert.match(started.message.content, /^\[Goal: demo\]/);
	assert.match(started.message.content, new RegExp(`Pi runs \`bash ${acceptance}\``));
	assert.match(started.message.content, /then an independent evaluator judges the change against the rubric below/);
	assert.match(started.message.content, /## Judge rubric\n- README\.md has a usage example\./);
	assert.match(started.message.content, /Publishing and releasing are not allowed/);
	assert.match(started.message.content, /Nobody will answer questions while the goal runs\./);
	assert.match(started.message.content, /needs something the goal does not allow .*outside your reach blocks you, do not work around it; stop and explain why with the evidence\. The independent evaluator decides/);
	assert.match(started.message.content, /If the check, the rubric or the goal looks wrong or harmful, do not work around it; stop and explain why[\s\S]*it corrects a wrong check itself, and hands the goal to the user when only they can resolve it\./);
	assert.doesNotMatch(started.message.content, /goal_block/);
	assert.match(started.message.content, /Do not run the full check: Pi runs it when you stop\. Before you stop, end every background job/);
	assert.deepEqual(Object.keys(branch.at(-1).data.bases), ["."], "without repos the goal root's repository is judged");
	assert.match(branch.at(-1).data.bases["."], /^[0-9a-f]{40}$/, "the goal records the commit it started from");
	assert.match(started.message.content, /Pi collects the diff from these Git repositories: \.\. Work outside them does not count\./);
	assert.match(started.message.content, /## Objective\nCreate done\.txt\./);

	await run("another task");
	assert.match(lastNotice().message, /goal demo is active; run \/goal stop first/);
	await run("start demo");
	assert.match(lastNotice().message, /goal demo is active/);

	for (const [toolName, input] of [
		["write", { path: goalFile, content: "x" }],
		["edit", { path: join(project, acceptance), edits: [] }],
		["apply_patch", { input: `*** Begin Patch\n*** Update File: ${acceptance}\n*** End Patch` }],
		["bash", { command: `echo 'exit 0' > ${acceptance}` }],
		["bash", { command: `sed -i 's/1/0/' ${join(project, acceptance)}` }],
	]) {
		const result = await toolCall(toolName, input);
		assert.equal(result?.block, true, `${toolName} ${JSON.stringify(input)} must be blocked`);
		assert.match(result.reason, /is locked while it runs; if it looks wrong or harmful, do not work around it; stop and explain why/);
	}
	assert.equal(await toolCall("bash", { command: `cat ${acceptance}` }), undefined, "reading a locked file is allowed");
	assert.equal(await toolCall("write", { path: "src/done.ts", content: "x" }), undefined, "other files stay writable");

	seenStatuses.length = 0;
	seenWidgets.length = 0;
	const first = await settle();
	assert.match(seenStatuses[0], /^🎯 demo · running check 0:0\d · failures 0\/3$/, "the footer shows the check while it runs");
	assert.match(seenStatuses.at(-1), /^🎯 demo · reviewing 0:0\d · failures 0\/3$/, "the footer shows the review while it runs");
	assert.equal(seenWidgets.length, 2, "the tail widget updates for check and review");
	assert.equal(seenWidgets[0].options?.placement, "belowEditor");
	assert.match(seenWidgets[0].value[0], /^tail -f .*check\.log$/);
	assert.equal(seenWidgets[1].options?.placement, "belowEditor");
	assert.match(seenWidgets[1].value[0], /^tail -f .*review\.log$/);
	assert.equal(widgets.has("goal-log"), false, "the tail widget clears after the round ends");
	assert.equal(reviews.at(-1).passed, false, "failed checks are reviewed too");
	assert.equal(reviews.at(-1).thinking, undefined, "without a configured level the reviewer uses the Pi default");
	assert.match(reviews.at(-1).prompt, /Exit: 1[\s\S]*done\.txt is missing/);
	assert.equal(first.continue, true);
	assert.equal(first.entries[0].content, "keep me", "earlier settle entries are preserved");
	assert.equal(first.entries[1].customType, "goal-check");
	assert.match(first.entries[1].content, /is not done \(failure 1 of 3 in a row\)\.\nReason: the check script failed: .* exited 1\./);
	const checkLog = join(tmpdir(), "pi-goal", `goal-test-${process.pid}`, "demo", "check.log");
	assert.match(first.entries[1].content, new RegExp(`Full output: ${checkLog.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), "the worker can read the whole check output");
	assert.match(readFileSync(checkLog, "utf8"), /^\$ bash tests\/acceptance\/demo\.sh\n[\s\S]*done\.txt is missing\n[\s\S]*# exit 1: /, "the check output is streamed to a log");
	assert.equal(reviews.at(-1).log, join(dirname(checkLog), "review.log"), "the independent evaluator logs beside the check");
	await run("status");
	assert.match(lastNotice().message, new RegExp(`logs of the latest round \\(tail -f\\): .*check\\.log, .*review\\.log`));
	assert.match(first.entries[1].content, /done\.txt is missing/);
	assert.match(first.entries[1].content, /Nobody will answer questions; follow the rules from the goal start\.$/);
	assert.equal(reviews.at(-1).fixable, undefined, "a lone goal file has no check files the independent evaluator may correct");
	assert.equal(statuses.get("goal"), `🎯 demo · failures 1/${MAX_FAILURES}`);
	assert.doesNotMatch(reviews.at(-1).prompt, /Earlier verdicts/, "the first review has no history");
	await settle();
	assert.match(reviews.at(-1).prompt, /Earlier verdicts of this run, oldest first:\n\{"decision":"continue","summary":"Independent review"/, "a later review sees what the run was told before");
	const blocked = await settle();
	assert.equal(blocked.continue, true, "a blocked goal gets one turn to report");
	assert.match(blocked.entries[1].content, /is blocked: it is still not done after 3 tries in a row\.\nLast reason: the check script failed: .* exited 1\.[\s\S]*done\.txt is missing[\s\S]*Stop working on the goal/);
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(statuses.get("goal"), "🎯 demo blocked · /goal resume");
	assert.match(blocked.entries[1].content, /run \/goal resume after the fix/);
	await handlers.get("session_start")({}, ctx);
	const instructions = () => handlers.get("before_agent_start")({ systemPrompt: "Existing instructions" }, ctx);
	assert.match(instructions().systemPrompt, /^Existing instructions[\s\S]*run \/goal resume after the fix/);
	await run("status");
	assert.match(lastNotice().message, /run \/goal resume to keep the original Git baseline/);
	assert.equal(await settle(), undefined, "a blocked goal no longer runs the check");
	assert.equal(await toolCall("write", { path: goalFile, content: "x" }), undefined, "a blocked goal unlocks its files so the user can fix them");

	const originalBases = branch.at(-1).data.bases;
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-qm", "advance baseline");
	markDone();
	await run("start demo");
	assert.match(lastNotice().message, /resumed with the original Git baseline/);
	assert.equal(instructions(), undefined, "no pause instructions once active");
	assert.deepEqual(branch.at(-1).data.bases, originalBases, "same-name start resumes without a fresh baseline or initial failing check");
	markUndone();
	assert.equal(branch.at(-1).data.status, "active");
	assert.equal(branch.at(-1).data.failures, 0, "resume starts a fresh count");
	assert.equal(messages.at(-1).message.customType, "goal-start");

	await settle();
	assert.equal(branch.at(-1).data.failures, 1);
	assert.equal(await settle(undefined, "error"), undefined, "a failed model call does not run the check");
	assert.equal(branch.at(-1).data.failures, 1, "a failed model call is not counted");
	assert.equal(branch.at(-1).data.status, "active");
	assert.match(lastNotice().message, /the model call failed, so the check did not run/);
	const judgeCallsBefore = reviews.length;
	await run("resume");
	assert.equal(branch.at(-1).data.status, "active");
	assert.equal(branch.at(-1).data.failures, 1, "resuming an active goal keeps its failure count");
	assert.equal(reviews.length, judgeCallsBefore, "resuming an active goal does not re-probe the judge");
	assert.equal(messages.at(-1).message.customType, "goal-resume");
	assert.deepEqual(messages.at(-1).options, { triggerTurn: true });
	assert.match(messages.at(-1).message.content, /^\[Goal: demo\] Continue working on the goal/);
	assert.equal(await settle(undefined, "aborted"), undefined, "Escape skips the check");
	assert.equal(branch.at(-1).data.failures, 1);

	const reviewsBeforeDefer = reviews.length;
	assert.equal(await settle(undefined, "completed", { continue: true }), undefined, "an earlier extension continuation defers the check");
	assert.equal(reviews.length, reviewsBeforeDefer);
	assert.equal(branch.at(-1).data.failures, 1);

	const bgHandlers = new Map();
	const bgApi = {
		on(name, handler) {
			const list = bgHandlers.get(name) ?? [];
			list.push(handler);
			bgHandlers.set(name, list);
			return () => {};
		},
		sendMessage() {},
	};
	const bgJobs = bindSessionJobRuntime(bgApi);
	const bgCtx = { cwd: ctx.cwd, isIdle: () => true, sessionManager: ctx.sessionManager, ui: ctx.ui };
	for (const handler of bgHandlers.get("session_start") ?? []) await handler({}, bgCtx);
	let finishBgJob;
	const runningBg = bgJobs.requireRuntime().start({
		kind: "shell",
		label: "simulator run",
		run: () => new Promise((resolve) => { finishBgJob = () => resolve({ status: "completed" }); }),
		completion: (job) => ({
			id: job.id,
			group: "background-task",
			payload: job,
			render: () => ({ customType: "background-task-finished", content: "done", display: true, details: {} }),
		}),
	});
	assert.equal(await settle(), undefined, "running background jobs defer the goal check");
	assert.equal(reviews.length, reviewsBeforeDefer);
	assert.equal(branch.at(-1).data.failures, 1);
	finishBgJob();
	await runningBg.settled;
	assert.equal(await settle(), undefined, "a pending background completion delivery still defers the goal check");
	assert.equal(reviews.length, reviewsBeforeDefer);
	bgJobs.requireRuntime().consume(runningBg.id);
	for (const handler of bgHandlers.get("session_shutdown") ?? []) await handler({}, bgCtx);

	markDone();
	seenWidgets.length = 0;
	const completed = await settle();
	assertComplete(completed, "demo");
	assert.equal(completed.entries[0].content, "keep me", "earlier entries are kept");
	assert.equal(branch.at(-1).data.status, "complete");
	assert.match(lastNotice().message, /Goal demo is complete/);
	assert.equal(statuses.get("goal"), "✅ demo complete", "the footer keeps showing the finished goal");
	assert.equal(seenWidgets.length, 2, "completion round showed check and review tail widgets");
	assert.equal(widgets.has("goal-log"), false, "the tail widget clears after completion while the footer status stays");
	await run("resume");
	assert.match(lastNotice().message, /no active, blocked or stopped goal to resume/);
	assert.equal(instructions(), undefined, "the worker already saw the completion entry");

	await handlers.get("session_start")({ reason: "resume" }, ctx);
	await run("status");
	assert.match(lastNotice().message, /^Goal demo: complete\ncheck: bash tests\/acceptance\/demo\.sh/, "state is rebuilt from the session branch");

	await run("another task");
	assert.equal(statuses.has("goal"), false, "a new goal's interview clears the finished goal from the footer");
	await handlers.get("session_start")({ reason: "resume" }, ctx);
	assert.equal(statuses.has("goal"), false, "it stays cleared after the session is restored");
	await run("status");
	assert.match(lastNotice().message, /^Goal demo: complete/, "the result is still available");

	markUndone();
	await run("start demo");
	writeFileSync(join(project, acceptance), "exit 0\n");
	const tampered = await settle();
	assert.match(tampered.entries[1].content, new RegExp(`${acceptance} changed during the run`));
	assert.equal(branch.at(-1).data.status, "blocked", "a changed check blocks the goal even though it now passes");
	assert.equal(lastNotice().level, "error");

	await run("stop");
	assert.equal(branch.at(-1).data.status, "stopped");
	assert.equal(statuses.has("goal"), false);
	await run("stop");
	assert.match(lastNotice().message, /no active or blocked goal to stop/);

	const stoppedRun = branch.at(-1).data;
	writeFileSync(join(project, acceptance), checkScript);
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-qm", "work before the stop");
	markDone();
	await run("resume");
	assert.equal(branch.at(-1).data.status, "active", "a stopped goal resumes even when its check already passes");
	assert.deepEqual(branch.at(-1).data.bases, stoppedRun.bases, "resuming a stopped goal keeps the original Git baseline");
	assert.notEqual(branch.at(-1).data.locked[acceptance], undefined);
	replies.push("continue");
	await settle();
	markUndone();
	await run("stop");
	assert.match(lastNotice().message, /\/goal resume continues this run; \/goal start demo begins a new one/);
	await run("start demo");
	assert.notDeepEqual(branch.at(-1).data.bases, stoppedRun.bases, "starting again records a new baseline");
	replies.push("blocked");
	const judgedBlocked = await settle();
	assert.match(judgedBlocked.entries[1].content, /is blocked\.\nReason: the check script failed: [\s\S]*blocked: Independent review[\s\S]*report without further tools/);
	assert.doesNotMatch(reviews.at(-1).prompt, /Earlier verdicts/, "a new run does not inherit the verdicts of the old one");
	assert.equal(branch.at(-1).data.status, "blocked", "only the independent evaluator's verdict blocks the goal");
	assert.equal(branch.at(-1).data.failures, 0, "a blocked verdict is not counted as a failure");
	assert.equal((await toolCall("write", { path: acceptance, content: "x" })).block, true, "the report turn cannot edit the check");
	assert.equal((await toolCall("bash", { command: `bash ${acceptance}` })).block, true, "the report turn cannot run the check by hand");
	await handlers.get("agent_settled")({ aborted: false }, ctx);
	assert.equal(await toolCall("write", { path: acceptance, content: "x" }), undefined, "once the report is done, the files are unlocked for the user");
	writeFileSync(join(project, acceptance), checkScript.replace("missing", "still missing"));
	await run("resume");
	assert.equal(branch.at(-1).data.status, "active", "after the user fixes the check, resume restarts the goal");
	assert.equal(branch.at(-1).data.reason, undefined);
	assert.match((await settle()).entries[1].content, /done\.txt is still missing/, "resume locks the fixed check");
	replies.push("fix_verify");
	const unfixable = await settle();
	assert.match(unfixable.entries[1].content, /the independent evaluator found the check defective, and a lone goal file has no check files it may correct/);
	assert.equal(branch.at(-1).data.status, "blocked");
	await handlers.get("agent_settled")({ aborted: false }, ctx);
	await run("stop");

	const toolResult = (event) => handlers.get("tool_result")(event, ctx);
	writeFileSync(join(project, acceptance), checkScript);
	await run("start demo");
	assert.equal(await toolResult({ content: [{ type: "text", text: "ran" }] }), undefined, "a tool call that leaves locked files alone is untouched");
	writeFileSync(join(project, acceptance), "exit 0\n");
	const caught = await toolResult({ content: [{ type: "text", text: "ran" }], structuredContent: { kept: true } });
	assert.equal(caught.content[0].text, "ran");
	assert.match(caught.content[1].text, new RegExp(`goal: Goal demo is blocked: ${acceptance} changed during the run`));
	assert.deepEqual(caught.structuredContent, { kept: true }, "the original structured result is kept");
	assert.equal(branch.at(-1).data.status, "blocked", "a change that slipped past the write lock blocks the goal right after the call");
	assert.equal(await settle(), undefined, "the goal is already blocked when the model stops");
	await run("stop");
	writeFileSync(join(project, acceptance), checkScript);

	writeFileSync(join(goalsDir, "once.md"), goalText.replace("publish: forbidden\n", "publish: forbidden\nmax_failures: 1\n"));
	await run("start once");
	assert.equal(statuses.get("goal"), "🎯 once · failures 0/1");
	assert.match(messages.at(-1).message.content, /at most 1 times in a row/);
	const once = await settle();
	assert.match(once.entries[1].content, /is blocked: it is still not done after 1 tries in a row/);
	assert.equal(branch.at(-1).data.status, "blocked", "max_failures sets how many failures block the goal");
	await run("stop");

	markUndone();
	writeFileSync(join(goalsDir, "chat.md"), goalText.replace("judge_model: test/judge-1", "judge_model: test/chat-1"));
	await run("start chat");
	assert.match(lastNotice().message, /Evaluator test\/chat-1 is unavailable/);
	knownModels["test/chat-1"] = { provider: "test", id: "chat-1", api: "pi-acp" };
	const entriesBefore = branch.length;
	await run("start chat");
	assert.match(lastNotice().message, /Evaluator test\/chat-1 is not supported: ACP[\s\S]*Change judge_model in \.pi\/goals\/chat\.md\. judgeModel in goal\.json applies only to new goals/);
	assert.equal(branch.length, entriesBefore, "an ACP reviewer is rejected before the goal starts");
	delete knownModels["test/chat-1"];
	const available = ctx.modelRegistry.getAvailable;
	ctx.modelRegistry.getAvailable = () => [];
	await run("start demo");
	assert.match(lastNotice().message, /Evaluator test\/judge-1 is unavailable/, "credentials checked before starting");
	ctx.modelRegistry.getAvailable = available;
	assert.equal(branch.at(-1).data.status, "stopped");
	writeFileSync(join(defaultAgentDir, "goal.json"), JSON.stringify({ judgeThinking: "low" }));
	await run("start demo");
	assert.equal(branch.at(-1).data.status, "active");
	judgeModel.api = "pi-acp";
	const sent = messages.length;
	await run("resume");
	assert.equal(branch.at(-1).data.status, "blocked", "an active goal with an unusable reviewer blocks before more work");
	assert.match(lastNotice().message, /is not supported: ACP[\s\S]*Change judge_model in \.pi\/goals\/demo\.md/);
	assert.equal(messages.length, sent, "the worker is not started");
	delete judgeModel.api;
	await run("resume");
	assert.equal(branch.at(-1).data.status, "active");
	markDone();
	writeFileSync(join(project, "README.md"), "# Demo\n\n    node demo.mjs\n");
	replies.push("continue");
	const rejected = await settle();
	const asked = reviews.at(-1);
	assert.equal(asked.name, "test/judge-1");
	assert.equal(asked.passed, true);
	assert.equal(asked.thinking, "low", "goal.json sets the level when the goal file omits it");
	assert.match(asked.prompt, /README\.md has a usage example\.[\s\S]*README\.md names the output\./);
	assert.match(asked.prompt, /## Diff since the goal started/);
	assert.match(asked.prompt, /### README\.md\n# Demo/);
	assert.match(rejected.entries[1].content, /the check script passed, but the independent evaluator rejected[\s\S]*README\.md names the output/);
	assert.ok(rejected.entries[1].content.includes(`Independent evaluator log: ${reviews.at(-1).log}`));
	assert.doesNotMatch(rejected.entries[1].content, /usage example/);
	replies.push("abort");
	assert.equal(await settle(), undefined, "an aborted review neither passes nor counts");
	delete ctx.signal;
	assert.equal(branch.at(-1).data.failures, 1);
	replies.push(new Error("rate limited"));
	const broken = await settle();
	assert.match(broken.entries[1].content, /is blocked\.[\s\S]*rate limited/);
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(branch.at(-1).data.failures, 1, "a reviewer error is not counted against the worker");
	await handlers.get("agent_settled")({ aborted: false }, ctx);
	await run("status");
	assert.match(lastNotice().message, /judge: test\/judge-1 \(thinking: low\)\n/);
	await run("resume");
	ctx.hasUI = false;
	assert.equal(await settle(), undefined, "print mode keeps the worker's reply last");
	ctx.hasUI = true;
	assert.equal(branch.at(-1).data.status, "complete");
	const nextTurn = handlers.get("before_agent_start")({ systemPrompt: "x" }, ctx);
	assert.equal(nextTurn.message.customType, "goal-complete", "the next prompt tells the worker the goal finished");
	assert.match(nextTurn.message.content, /^✅ Goal demo is complete\nCheck: .* exit 0, passed\./);
	assert.equal(branch.at(-1).data.unannounced, undefined);
	assert.equal(handlers.get("before_agent_start")({ systemPrompt: "x" }, ctx), undefined, "the note is delivered once");
	rmSync(join(defaultAgentDir, "goal.json"));
	assert.match(lastNotice().message, /the check script and the independent evaluator passed/);

	branch.push({ type: "custom", customType: "goal-state", data: { ...branch.at(-1).data, bases: undefined, base: "a".repeat(40) } });
	await handlers.get("session_start")({ reason: "resume" }, ctx);
	await run("status");
	assert.match(lastNotice().message, /\nrepos: \.\n/, "a goal saved before repos existed judges the root repository");

	// A parent folder whose .gitignore hides the nested repository the task changes, like a monorepo checkout.
	const parent = join(project, "parent");
	const nestedDir = join(parent, CONFIG_DIR_NAME, "goals", "nested");
	const nested = `${CONFIG_DIR_NAME}/goals/nested`;
	mkdirSync(nestedDir, { recursive: true });
	mkdirSync(join(parent, "app"));
	mkdirSync(join(parent, "lib"));
	const gitIn = (dir, ...args) => assert.equal(spawnSync("git", args, { cwd: dir }).status, 0, `git ${args.join(" ")} in ${dir}`);
	const commitAll = (dir) => { gitIn(dir, "init", "-q"); gitIn(dir, "add", "-A"); gitIn(dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base"); };
	writeFileSync(join(parent, "app", "main.txt"), "old\n");
	commitAll(join(parent, "app"));
	writeFileSync(join(parent, "lib", "lib.txt"), "lib\n");
	commitAll(join(parent, "lib"));
	writeFileSync(join(parent, ".gitignore"), `app/\n${CONFIG_DIR_NAME}/\n`);
	writeFileSync(join(nestedDir, "check.sh"), "test -f app/done.txt || { echo 'app/done.txt is missing'; exit 1; }\n");
	const nestedGoal = goalText.replace(`check: bash ${acceptance}`, 'check: bash "$GOAL_DIR/check.sh"').replace(`protect:\n  - ${acceptance}\n`, "repos:\n  - .\n  - app/\n");
	writeFileSync(join(nestedDir, "goal.md"), nestedGoal.replace("  - app/\n", "  - missing\n"));
	gitIn(parent, "init", "-q");
	gitIn(parent, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "base");
	const parentCtx = { ...ctx, cwd: parent };
	const runIn = (args) => goal.handler(args, parentCtx);
	await run("stop");
	await handlers.get("session_start")({ reason: "startup" }, parentCtx);
	assert.deepEqual(goal.getArgumentCompletions("start n").map((item) => item.value), ["start nested"], "a goal directory is offered by name");

	await runIn("start nested");
	assert.match(lastNotice().message, /repos: missing is not a Git repository/);
	writeFileSync(join(nestedDir, "goal.md"), nestedGoal);
	writeFileSync(join(parent, CONFIG_DIR_NAME, "goals", "nested.md"), nestedGoal);
	await runIn("start nested");
	assert.match(lastNotice().message, /both .*nested\/goal\.md and .*nested\.md exist/);
	rmSync(join(parent, CONFIG_DIR_NAME, "goals", "nested.md"));

	const before = notifications.length;
	await runIn("start nested");
	assert.ok(notifications.slice(before).some(({ message, level }) => level === "warning" && message.includes(`${nested} is ignored by Git`) && message.includes("then add `!.pi/goals/`")), "an ignored goal directory is reported, with the .gitignore fix");
	const active = branch.at(-1).data;
	assert.equal(active.status, "active");
	assert.deepEqual(Object.keys(active.bases), [".", "app"], "each listed repository records its own commit");
	assert.deepEqual(Object.keys(active.locked), [nested], "the whole goal directory is locked, with no protect entry");
	assert.match(messages.at(-1).message.content, /these Git repositories: \., app\./);

	const settleIn = () => handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, parentCtx);
	const nestedCheck = readFileSync(join(nestedDir, "check.sh"), "utf8");
	const debugPath = (message) => {
		const path = message.match(/Disposable debug copy: (.+)/)?.[1];
		assert.ok(path && path.startsWith(join(tmpdir(), "pi-goal-debug-")));
		return path;
	};
	const debug = debugPath(messages.at(-1).message.content);
	assert.equal(readFileSync(join(debug, "check.sh"), "utf8"), nestedCheck);
	writeFileSync(join(debug, "check.sh"), "exit 0\n");
	writeFileSync(join(debug, "build.cache"), "not evidence");
	assert.equal(await handlers.get("tool_result")({ content: [] }, parentCtx), undefined);
	const toolCallIn = (toolName, input) => handlers.get("tool_call")({ toolName, input }, parentCtx);
	for (const [toolName, input] of [
		["write", { path: `${nested}/check.sh`, content: "exit 0" }],
		["write", { path: join(parent, nested, "extra.sh"), content: "x" }],
		["bash", { command: `echo 'exit 0' > ${nested}/check.sh` }],
		["bash", { command: `rm -rf ${nested}` }],
	]) {
		assert.equal((await toolCallIn(toolName, input))?.block, true, `${toolName} ${JSON.stringify(input)} must be blocked`);
	}
	assert.equal(await toolCallIn("bash", { command: `echo x > ${nested}-notes/a.md` }), undefined, "a sibling path that only shares the prefix stays writable");

	replies.push({ check: "test -f app/ready.txt || { echo 'app/ready.txt is missing'; exit 1; }\n" });
	const fixed = await settleIn();
	assert.equal(reviews.at(-1).passed, false, "a passing debug copy cannot satisfy the gate");
	assert.match(reviews.at(-1).prompt, /app\/done.txt is missing/);
	assert.equal(existsSync(debug), false);
	const refreshed = debugPath(fixed.entries[0].content);
	assert.equal(existsSync(join(refreshed, "build.cache")), false);
	const corrected = readFileSync(join(nestedDir, "check.sh"), "utf8");
	assert.match(corrected, /app\/ready\.txt/);
	assert.equal(readFileSync(join(refreshed, "check.sh"), "utf8"), corrected);
	await handlers.get("session_shutdown")({}, parentCtx);
	assert.equal(existsSync(refreshed), false);
	await handlers.get("session_start")({ reason: "resume" }, parentCtx);
	const restored = debugPath(instructions().systemPrompt);
	assert.equal(readFileSync(join(restored, "check.sh"), "utf8"), corrected, "session restore uses the corrected original");
	await runIn("resume");
	assert.equal(existsSync(restored), false);
	const resumed = debugPath(messages.at(-1).message.content);
	await runIn("status");
	assert.ok(lastNotice().message.includes(`debug copy: ${resumed}`));
	assert.equal(reviews.at(-1).fixable, realpathSync(nestedDir), "the independent evaluator may correct the files in the goal directory");
	assert.match(fixed.entries[0].content, /corrected it \(correction 1 of 2\)\. This round is not counted as a failure\.\nfix_verify: check\.sh looked for the wrong file[\s\S]*the next time you stop, Pi runs the corrected check/);
	assert.equal(branch.at(-1).data.status, "active");
	assert.equal(branch.at(-1).data.failures, 0);
	assert.equal(branch.at(-1).data.checkFixes, 1);
	assert.notEqual(branch.at(-1).data.locked[nested], active.locked[nested], "the corrected check is locked again");
	assert.equal((await toolCallIn("write", { path: `${nested}/check.sh`, content: "exit 0" }))?.block, true, "the worker still cannot edit the corrected check");
	assert.match((await settleIn()).entries[0].content, /app\/ready\.txt is missing/, "the next round runs the corrected check");
	replies.push("fix_verify");
	assert.match((await settleIn()).entries[0].content, /found the check defective but did not correct it/, "fix_verify without a correction blocks the goal");
	assert.equal(existsSync(resumed), false);
	assert.equal(branch.at(-1).data.status, "blocked");
	await handlers.get("agent_settled")({ aborted: false }, parentCtx);
	writeFileSync(join(nestedDir, "check.sh"), nestedCheck);
	await runIn("resume");
	assert.equal(branch.at(-1).data.checkFixes, undefined, "resume starts a fresh correction count");
	replies.push({ check: "exit 1\n" }, { check: "exit 2\n" });
	await settleIn();
	await settleIn();
	assert.equal(branch.at(-1).data.checkFixes, 2);
	await settleIn();
	assert.equal(reviews.at(-1).fixable, undefined, "after two corrections the independent evaluator may not correct the check again");
	await runIn("status");
	assert.match(lastNotice().message, /check corrections by the independent evaluator: 2\/2/);
	replies.push("fix_verify");
	assert.match((await settleIn()).entries[0].content, /it was already corrected 2 times/);
	await handlers.get("agent_settled")({ aborted: false }, parentCtx);
	writeFileSync(join(nestedDir, "check.sh"), nestedCheck);
	await runIn("resume");
	replies.push({ check: "exit 0\n", decision: "continue" });
	assert.match((await settleIn()).entries[0].content, new RegExp(`${nested} changed during the run`), "a check changed without fix_verify blocks the goal");
	await handlers.get("agent_settled")({ aborted: false }, parentCtx);
	writeFileSync(join(nestedDir, "check.sh"), nestedCheck);
	await runIn("resume");

	writeFileSync(join(parent, "app", "main.txt"), "new\n");
	writeFileSync(join(parent, "app", "done.txt"), "done\n");
	assertComplete(await settleIn(), "nested");
	const evidence = reviews.at(-1).prompt;
	assert.match(evidence, /--- a\/app\/main\.txt\n\+\+\+ b\/app\/main\.txt/, "a listed repository's diff is shown with its path");
	assert.match(evidence, /### app\/done\.txt\ndone/, "new files in a listed repository are shown");
	assert.match(evidence, /### lib\/\n\(a nested repository; its changes are shown only when the goal lists it under repos\)/, "an unlisted nested repository is named, not read as a deleted file");
	assert.equal(branch.at(-1).data.status, "complete");

	await runIn("stop");
	rmSync(join(parent, "app", "done.txt"));
	await runIn("start nested");
	assert.equal(branch.at(-1).data.status, "active");
	writeFileSync(join(nestedDir, "extra.sh"), "exit 0\n");
	const added = await handlers.get("tool_result")({ content: [{ type: "text", text: "ran" }] }, parentCtx);
	assert.match(added.content[1].text, new RegExp(`${nested} changed during the run`), "a file added to the goal directory blocks the goal");
	await runIn("stop");
	rmSync(join(nestedDir, "extra.sh"));
	const script = join(nestedDir, "check.sh");
	writeFileSync(script, "echo 'build exceeded 10s' >&2; exit 124\n");
	replies.push("blocked");
	await runIn("start nested");
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(branch.at(-1).data.lastCheck, "timed_out");
	assert.equal(reviews.at(-1).passed, false);
	assert.match(reviews.at(-1).prompt, /Check status: timed_out\nExit: 124[\s\S]*build exceeded 10s/);
	await runIn("status");
	assert.match(lastNotice().message, /last check: timed_out/);
	replies.push({ check: "exit 1\n" });
	await runIn("resume");
	assert.equal(branch.at(-1).data.lastCheck, "failed", "resume reruns the corrected initial check before starting");
	assert.equal(branch.at(-1).data.checkFixes, 1);
	assert.equal(branch.at(-1).data.failures, 0);
	await runIn("stop");
	writeFileSync(script, "exit 124\n");
	replies.push("continue", "continue", "blocked");
	await runIn("start nested");
	assert.match(messages.at(-1).message.content, /Initial check timed_out.*Independent evaluator/);
	assert.equal(branch.at(-1).data.failures, 0, "the startup probe does not charge the worker");
	assert.match((await settleIn()).entries[0].content, /timed_out:[^\n]+exited 124/);
	assert.equal(branch.at(-1).data.failures, 1, "continue counts the implementation failure, not the timeout itself");
	await settleIn();
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(branch.at(-1).data.failures, 1);
	assert.equal(branch.at(-1).data.lastCheck, "timed_out");
	await runIn("stop");
	symlinkSync(join(parent, "app", "main.txt"), join(nestedDir, "link"));
	await runIn("start nested");
	assert.match(lastNotice().message, /Only regular files and directories can be copied/);
	assert.equal(branch.at(-1).data.status, "stopped", "never fall back to executing an original with links");
	rmSync(join(nestedDir, "link"));
	writeFileSync(script, "exit 1\n");
	await runIn("start nested");
	const beforeShutdown = debugPath(messages.at(-1).message.content);
	await handlers.get("session_shutdown")({}, parentCtx);
	writeFileSync(script, "exit 0\n");
	await handlers.get("session_start")({ reason: "resume" }, parentCtx);
	assert.equal(branch.at(-1).data.status, "blocked", "session restore must not accept a changed original");
	assert.match(branch.at(-1).data.reason, /Copy does not match locked/);
	assert.equal(existsSync(beforeShutdown), false);
} finally {
	if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
	rmSync(project, { recursive: true, force: true });
	rmSync(join(tmpdir(), "pi-goal", `goal-test-${process.pid}`), { recursive: true, force: true });
}
console.log("Goal extension tests passed");
