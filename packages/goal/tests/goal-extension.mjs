import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import registerGoal, { parseCommand } from "../extensions/goal.ts";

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
const tools = new Map();
let activeTools = ["read", "bash", "write"];
let allowBlockTool = true;
const pi = {
	on(name, handler) { handlers.set(name, handler); },
	registerCommand(name, definition) { commands.set(name, definition); },
	registerTool(definition) {
		tools.set(definition.name, definition);
		if (definition.defaultActive !== false) activeTools.push(definition.name);
	},
	getActiveTools() { return [...activeTools]; },
	setActiveTools(names) { activeTools = names.filter((name) => allowBlockTool || name !== "goal_block"); },
	appendEntry(customType, data) { branch.push({ type: "custom", customType, data: structuredClone(data) }); },
	sendMessage(message, options) { messages.push({ message, options }); },
	async exec(command, args, options) {
		const result = spawnSync(command, args, { cwd: options.cwd, encoding: "utf8" });
		return { code: result.status, stdout: result.stdout, stderr: result.stderr, killed: false };
	},
};
const judgeModel = { type: "classifier", provider: "test", id: "judge-1" };
const knownClassifiers = { "test/judge-1": judgeModel };
const classifyCalls = [];
const classifyReplies = [];
const ctx = {
	cwd: project,
	hasUI: true,
	modelRegistry: {
		async getAvailableOfType(type) { return type === "classifier" ? Object.values(knownClassifiers) : []; },
		findOfType(type, provider, id) { return type === "classifier" ? knownClassifiers[`${provider}/${id}`] : undefined; },
		async classify(model, context) {
			classifyCalls.push({ model, context });
			const allPass = Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: 0.9 }]));
			return classifyReplies.shift() ?? { stopReason: "stop", answers: allPass };
		},
	},
	ui: {
		notify(message, level) { notifications.push({ message, level }); },
		setStatus(key, value) { if (value === undefined) statuses.delete(key); else statuses.set(key, value); },
	},
	sessionManager: { getBranch: () => branch },
	async waitForIdle() {},
};
const lastNotice = () => notifications.at(-1);

registerGoal(pi);
const goal = commands.get("goal");
const run = (args) => goal.handler(args, ctx);
const settle = (entries = [{ type: "custom_message", customType: "other", content: "keep me", display: false }], outcome = "completed") => handlers.get("agent_before_settle")({ entries, outcome }, ctx);
const toolCall = (toolName, input) => handlers.get("tool_call")({ toolName, input }, ctx);
const blockTool = tools.get("goal_block");
const callBlock = (reason) => blockTool.execute("call-1", { reason }, undefined, undefined, ctx);
const blockToolActive = () => activeTools.includes("goal_block");

try {
	assert.deepEqual(parseCommand("start a b"), { kind: "interview", task: "start a b" }, "start with more than one word is a task");
	assert.deepEqual(parseCommand("  stop  "), { kind: "stop" });
	assert.throws(() => parseCommand("start"), /usage/);

	await handlers.get("session_start")({ reason: "startup" }, ctx);
	assert.ok(blockTool, "goal_block is registered");
	assert.equal(blockToolActive(), false, "goal_block is hidden while no goal is active");
	const idle = await callBlock("nothing");
	assert.equal(idle.isError, true);
	assert.match(idle.content[0].text, /no goal is active/);
	assert.deepEqual(goal.getArgumentCompletions("").map((item) => item.value), ["start", "status", "resume", "stop"]);
	assert.deepEqual(goal.getArgumentCompletions("st").map((item) => item.value), ["start", "status", "stop"]);
	assert.deepEqual(goal.getArgumentCompletions("start d").map((item) => item.value), ["start demo"]);
	assert.equal(goal.getArgumentCompletions("stop x"), null);

	await run("");
	assert.match(lastNotice().message, /No goal in this session/);
	assert.equal(await settle(), undefined, "without a goal, settling is untouched");
	assert.equal(await toolCall("write", { path: goalFile, content: "x" }), undefined, "without a goal, the interview may write the goal file");

	delete knownClassifiers["test/judge-1"];
	await run("把 X 改成 Y");
	assert.match(lastNotice().message, /needs a decision \(classifier\) model to judge it, and none has working credentials/);
	assert.equal(messages.length, 0, "without a decision model the interview does not start");
	knownClassifiers["test/judge-1"] = judgeModel;

	await run("把 X 改成 Y");
	assert.equal(messages.length, 1);
	assert.equal(messages[0].message.customType, "goal-interview");
	assert.deepEqual(messages[0].options, { triggerTurn: true });
	assert.match(messages[0].message.content, /> 把 X 改成 Y/);
	assert.match(messages[0].message.content, new RegExp(`${CONFIG_DIR_NAME}/goals/<name>/goal\\.md`));
	assert.match(messages[0].message.content, /from the goal root and stops it after 30 minutes; it must `cd` into a repository itself/);
	assert.match(messages[0].message.content, /ignore the directory's contents \(`\.pi\/\*`\)/);
	assert.match(messages[0].message.content, /Ask exactly these five questions/);
	assert.match(messages[0].message.content, /these decision models: `test\/judge-1`\./, "the interview offers the decision models that can run, not a fixed one");
	assert.doesNotMatch(messages[0].message.content, /\{\{/);

	const agentDir = join(project, "agent");
	mkdirSync(agentDir);
	process.env.PI_CODING_AGENT_DIR = agentDir;
	try {
		knownClassifiers["test/judge-2"] = { type: "classifier", provider: "test", id: "judge-2" };
		await run("task with two decision models");
		assert.match(messages.at(-1).message.content, /these decision models: `test\/judge-1`, `test\/judge-2`\./, "without goal.json every available decision model is offered");
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "test/judge-2" }));
		await run("task with a configured judge");
		assert.match(messages.at(-1).message.content, /these decision models: `test\/judge-2`\./, "goal.json names the only judge offered");
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "test/missing" }));
		const before = messages.length;
		await run("task with a wrong judge");
		assert.match(lastNotice().message, /judge model test\/missing is not a known decision model; available: test\/judge-1, test\/judge-2/);
		writeFileSync(join(agentDir, "goal.json"), JSON.stringify({ judgeModel: "judge-2" }));
		await run("task with a malformed judge");
		assert.match(lastNotice().message, /goal\.json: judgeModel must be `provider\/model`/);
		writeFileSync(join(agentDir, "goal.json"), "{");
		await run("task with broken json");
		assert.match(lastNotice().message, /goal\.json is not valid JSON/);
		assert.equal(messages.length, before, "a bad goal.json stops the interview");
	} finally {
		process.env.PI_CODING_AGENT_DIR = defaultAgentDir;
		delete knownClassifiers["test/judge-2"];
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
	const startRun = run("start demo");
	await run("start demo");
	assert.match(lastNotice().message, /no need to repeat/);
	await startRun;
	assert.match(lastNotice().message, /Goal demo started/);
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
	assert.match(started.message.content, /then a separate decision model judges the change against the rubric below/);
	assert.match(started.message.content, /## Judge rubric\n- README\.md has a usage example\./);
	assert.match(started.message.content, /Publishing and releasing are not allowed/);
	assert.match(started.message.content, /Nobody will answer questions while the goal runs\./);
	assert.match(started.message.content, /needs something the goal does not allow .*outside your reach blocks you, do not do it; call goal_block with the reason/);
	assert.match(started.message.content, /If the check, the rubric or the goal is wrong or harmful, call goal_block with the reason instead of working around it/);
	assert.equal(blockToolActive(), true, "goal_block is offered while the goal is active");
	assert.deepEqual(activeTools.slice(0, 3), ["read", "bash", "write"], "other active tools are kept");
	assert.deepEqual(Object.keys(branch.at(-1).data.bases), ["."], "without repos the goal root's repository is judged");
	assert.match(branch.at(-1).data.bases["."], /^[0-9a-f]{40}$/, "the goal records the commit it started from");
	assert.match(started.message.content, /The judge sees only changes in these Git repositories: \.\. Work outside them does not count\./);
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
		assert.match(result.reason, /is locked while it runs; if it is wrong or harmful, call goal_block with the reason/);
	}
	assert.equal(await toolCall("bash", { command: `cat ${acceptance}` }), undefined, "reading a locked file is allowed");
	assert.equal(await toolCall("write", { path: "src/done.ts", content: "x" }), undefined, "other files stay writable");

	const first = await settle();
	assert.equal(first.continue, true);
	assert.equal(first.entries[0].content, "keep me", "earlier settle entries are preserved");
	assert.equal(first.entries[1].customType, "goal-check");
	assert.match(first.entries[1].content, /is not done \(failure 1 of 3 in a row\)\.\nReason: the check script failed: .* exited 1\./);
	assert.match(first.entries[1].content, /done\.txt is missing/);
	assert.match(first.entries[1].content, /or something outside your reach blocks you, call goal_block with the reason instead of working around it\.$/);
	assert.equal(statuses.get("goal"), `🎯 demo · failures 1/${MAX_FAILURES}`);
	await settle();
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
	assert.equal(blockToolActive(), false, "a blocked goal hides goal_block");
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
	const judgeCallsBefore = classifyCalls.length;
	await run("resume");
	assert.equal(branch.at(-1).data.status, "active");
	assert.equal(branch.at(-1).data.failures, 1, "resuming an active goal keeps its failure count");
	assert.equal(classifyCalls.length, judgeCallsBefore, "resuming an active goal does not re-probe the judge");
	assert.equal(messages.at(-1).message.customType, "goal-resume");
	assert.deepEqual(messages.at(-1).options, { triggerTurn: true });
	assert.match(messages.at(-1).message.content, /^\[Goal: demo\] Continue working on the goal/);
	assert.equal(await settle(undefined, "aborted"), undefined, "Escape skips the check");
	assert.equal(branch.at(-1).data.failures, 1);

	markDone();
	assert.equal(await settle(), undefined, "a passing check lets Pi settle");
	assert.equal(branch.at(-1).data.status, "complete");
	assert.match(lastNotice().message, /Goal demo is complete/);
	assert.equal(statuses.has("goal"), false);
	await run("resume");
	assert.match(lastNotice().message, /no active or blocked goal to resume/);

	await handlers.get("session_start")({ reason: "resume" }, ctx);
	await run("status");
	assert.match(lastNotice().message, /^Goal demo: complete\ncheck: bash tests\/acceptance\/demo\.sh/, "state is rebuilt from the session branch");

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

	writeFileSync(join(project, acceptance), checkScript);
	await run("start demo");
	assert.equal(blockToolActive(), true);
	assert.equal((await callBlock("  ")).isError, true);
	assert.equal(branch.at(-1).data.status, "active", "a blank reason cannot block a goal");
	await settle();
	const failuresBefore = branch.at(-1).data.failures;
	assert.equal(failuresBefore, 1);
	const selfBlocked = await callBlock("  demo.sh kills the device daemons before it checks them  ");
	assert.notEqual(selfBlocked.isError, true);
	assert.match(selfBlocked.content[0].text, /^Goal demo is blocked and its files are unlocked for the user\. Stop working on the goal now[\s\S]*following the goal's Report section/);
	assert.deepEqual(selfBlocked.details, { blocked: true, reason: "demo.sh kills the device daemons before it checks them" });
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(branch.at(-1).data.reason, "blocked by the model: demo.sh kills the device daemons before it checks them");
	assert.equal(branch.at(-1).data.failures, failuresBefore, "blocking is not counted as a failure");
	assert.equal(lastNotice().level, "warning");
	assert.match(lastNotice().message, /^Goal demo is blocked by the model: demo\.sh kills[\s\S]*fix the cause, then run \/goal resume/);
	assert.equal(blockToolActive(), false, "goal_block is hidden once the goal is blocked");
	assert.equal((await toolCall("write", { path: acceptance, content: "x" })).block, true);
	assert.equal((await toolCall("bash", { command: `bash ${acceptance}` })).block, true);
	assert.equal(await settle(), undefined, "a goal the model blocked lets Pi settle without running the check");
	await handlers.get("agent_settled")({ aborted: false }, ctx);
	assert.equal(await toolCall("write", { path: acceptance, content: "x" }), undefined, "a goal the model blocked unlocks its files for the user");
	assert.equal((await callBlock("again")).isError, true, "a blocked goal cannot be blocked again");
	await run("status");
	assert.match(lastNotice().message, /: blocked\n[\s\S]*reason: blocked by the model: demo\.sh kills/);
	writeFileSync(join(project, acceptance), checkScript.replace("missing", "still missing"));
	await run("resume");
	assert.equal(branch.at(-1).data.status, "active", "after the user fixes the check, resume restarts the goal");
	assert.equal(branch.at(-1).data.failures, 0);
	assert.equal(branch.at(-1).data.reason, undefined);
	assert.equal(blockToolActive(), true);
	assert.match((await settle()).entries[1].content, /done\.txt is still missing/, "resume locks the fixed check");
	await run("stop");
	assert.equal(blockToolActive(), false, "a stopped goal hides goal_block");

	branch.push({ type: "custom", customType: "goal-state", data: { ...branch.at(-1).data, status: "active" } });
	await handlers.get("session_start")({ reason: "resume" }, ctx);
	assert.equal(blockToolActive(), true, "reloading a session with an active goal offers goal_block again");
	await run("stop");

	allowBlockTool = false;
	writeFileSync(join(project, acceptance), checkScript);
	await run("start demo");
	assert.equal(blockToolActive(), false);
	assert.match(messages.at(-1).message.content, /wrong or harmful, stop and say so in your report instead of working around it/, "without goal_block (a --tools allowlist) the model is told to stop and report");
	assert.doesNotMatch(messages.at(-1).message.content, /goal_block/);
	assert.match((await toolCall("write", { path: goalFile, content: "x" })).reason, /if it is wrong or harmful, stop and say so in your report$/);
	assert.doesNotMatch((await settle()).entries[1].content, /goal_block/);
	await run("stop");
	allowBlockTool = true;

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
	assert.match(lastNotice().message, /judge model test\/chat-1 is not a known decision model; available: test\/judge-1/, "a chat model cannot judge");

	classifyReplies.push({ stopReason: "error", errorMessage: "No API key for test", answers: {} });
	await run("start demo");
	assert.match(lastNotice().message, /the judge model cannot be used: No API key for test; log in to its provider/, "a decision model without credentials is found before the run");
	assert.equal(branch.at(-1).data.status, "stopped");
	await run("start demo");
	assert.equal(branch.at(-1).data.status, "active");
	markDone();
	writeFileSync(join(project, "README.md"), "# Demo\n\n    node demo.mjs\n");
	classifyReplies.push({ stopReason: "stop", answers: { item_1: { type: "bool", probability: 0.93 }, item_2: { type: "bool", probability: 0.2 } } });
	const rejected = await settle();
	const asked = classifyCalls.at(-1);
	assert.deepEqual(asked.model, judgeModel, "judge_model picks the decision model");
	assert.deepEqual(asked.context.state.rubric_items, ["README.md has a usage example.", "README.md names the output."]);
	assert.match(asked.context.state.evidence, /## Diff since the goal started/);
	assert.match(asked.context.state.evidence, /### README\.md\n# Demo/, "new files are shown to the judge");
	assert.doesNotMatch(asked.context.state.evidence, /keep me/, "the judge does not see the working conversation");
	assert.deepEqual(Object.keys(asked.context.questions), ["item_1", "item_2"]);
	assert.equal(asked.context.questions.item_2.type, "bool");
	assert.match(asked.context.questions.item_2.instructions, /README\.md names the output\./);
	assert.match(rejected.entries[1].content, /is not done \(failure 1 of 3 in a row\)\.\nReason: the check script passed, but the judge model rejected the change against the rubric\.[\s\S]*rubric items not met \(each needs p >= 0\.9\):\n- README\.md names the output\. \(p=0\.20\)/);
	assert.doesNotMatch(rejected.entries[1].content, /usage example/, "only failing items are reported");
	classifyReplies.push({ stopReason: "aborted", answers: {} });
	assert.equal(await settle(), undefined, "an aborted judge neither passes nor counts");
	assert.equal(branch.at(-1).data.failures, 1);
	classifyReplies.push({ stopReason: "error", errorMessage: "rate limited", answers: {} });
	const broken = await settle();
	assert.match(broken.entries[1].content, /is blocked\.\nReason: the check script passed, but the judge model call failed: rate limited\.\n\nThis is outside your reach/);
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(branch.at(-1).data.failures, 1, "a judge that cannot run is not counted as the model's failure");
	await run("status");
	assert.match(lastNotice().message, /judge: test\/judge-1, each rubric item needs p >= 0\.9/);
	await run("resume");
	classifyReplies.push({ stopReason: "stop", answers: { item_1: { type: "bool", probability: 0.95 }, item_2: { type: "bool", probability: 0.8 } } });
	assert.match((await settle()).entries[1].content, /rubric items not met \(each needs p >= 0\.9\):\n- README\.md names the output\. \(p=0\.80\)/, "p=0.8 is not confident enough");
	classifyReplies.push({ stopReason: "stop", answers: { item_1: { type: "bool", probability: 0.95 }, item_2: { type: "bool", probability: 0.9 } } });
	assert.equal(await settle(), undefined, "every item at p >= 0.9 completes the goal");
	assert.equal(branch.at(-1).data.status, "complete");
	assert.match(lastNotice().message, /the check and the judge passed/);

	const thresholdDir = join(project, "agent-threshold");
	mkdirSync(thresholdDir);
	process.env.PI_CODING_AGENT_DIR = thresholdDir;
	writeFileSync(join(thresholdDir, "goal.json"), JSON.stringify({ passProbability: 0.95 }));
	markUndone();
	await run("start demo");
	await run("status");
	assert.match(lastNotice().message, /each rubric item needs p >= 0\.95/, "goal.json sets the threshold");
	markDone();
	classifyReplies.push({ stopReason: "stop", answers: { item_1: { type: "bool", probability: 0.99 }, item_2: { type: "bool", probability: 0.93 } } });
	assert.match((await settle()).entries[1].content, /each needs p >= 0\.95[\s\S]*\(p=0\.93\)/, "p=0.93 misses a goal.json threshold of 0.95");
	await run("stop");

	markUndone();
	writeFileSync(join(goalsDir, "lenient.md"), goalText.replace("publish: forbidden\n", "publish: forbidden\npass_probability: 0.75\n"));
	await run("start lenient");
	markDone();
	classifyReplies.push({ stopReason: "stop", answers: { item_1: { type: "bool", probability: 0.95 }, item_2: { type: "bool", probability: 0.8 } } });
	assert.equal(await settle(), undefined, "pass_probability in the goal file overrides goal.json");
	assert.equal(branch.at(-1).data.status, "complete");
	assert.equal(branch.at(-1).data.passProbability, 0.75);

	writeFileSync(join(thresholdDir, "goal.json"), JSON.stringify({ passProbability: 2 }));
	markUndone();
	await run("start demo");
	assert.match(lastNotice().message, /goal\.json: passProbability must be a number above 0 and at most 1/);
	process.env.PI_CODING_AGENT_DIR = defaultAgentDir;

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
	const nestedGoal = goalText.replace(`check: bash ${acceptance}`, `check: bash ${nested}/check.sh`).replace(`protect:\n  - ${acceptance}\n`, "repos:\n  - .\n  - app/\n");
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

	writeFileSync(join(parent, "app", "main.txt"), "new\n");
	writeFileSync(join(parent, "app", "done.txt"), "done\n");
	assert.equal(await handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, parentCtx), undefined);
	const evidence = classifyCalls.at(-1).context.state.evidence;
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
} finally {
	if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
	rmSync(project, { recursive: true, force: true });
}
console.log("Goal extension tests passed");
