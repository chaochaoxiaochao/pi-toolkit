import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import registerGoal, { MAX_FAILURES, parseCommand } from "../extensions/goal.ts";

const project = mkdtempSync(join(tmpdir(), "pi-goal-"));
const goalsDir = join(project, CONFIG_DIR_NAME, "goals");
const goalFile = `${CONFIG_DIR_NAME}/goals/demo.md`;
const acceptance = "tests/acceptance/demo.sh";
mkdirSync(goalsDir, { recursive: true });
mkdirSync(join(project, "tests/acceptance"), { recursive: true });
writeFileSync(join(project, acceptance), "test -f done.txt || { echo 'done.txt is missing'; exit 1; }\n");
const goalText = `---
check: bash ${acceptance}
publish: forbidden
protect:
  - ${acceptance}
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
writeFileSync(join(goalsDir, "broken.md"), "---\ncheck: true\npublish: allowed\n---\n## Objective\nx\n");
const markDone = () => writeFileSync(join(project, "done.txt"), "");
const markUndone = () => rmSync(join(project, "done.txt"), { force: true });

const handlers = new Map();
const commands = new Map();
const messages = [];
const branch = [];
const notifications = [];
const statuses = new Map();
const pi = {
	on(name, handler) { handlers.set(name, handler); },
	registerCommand(name, definition) { commands.set(name, definition); },
	appendEntry(customType, data) { branch.push({ type: "custom", customType, data: structuredClone(data) }); },
	sendMessage(message, options) { messages.push({ message, options }); },
	async exec(command, args, options) {
		const result = spawnSync(command, args, { cwd: options.cwd, encoding: "utf8" });
		return { code: result.status, stdout: result.stdout, stderr: result.stderr, killed: false };
	},
};
const ctx = {
	cwd: project,
	hasUI: true,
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
const settle = (entries = [{ type: "custom_message", customType: "other", content: "keep me", display: false }]) => handlers.get("agent_before_settle")({ entries }, ctx);
const toolCall = (toolName, input) => handlers.get("tool_call")({ toolName, input }, ctx);

try {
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

	await run("把 X 改成 Y");
	assert.equal(messages.length, 1);
	assert.equal(messages[0].message.customType, "goal-interview");
	assert.deepEqual(messages[0].options, { triggerTurn: true });
	assert.match(messages[0].message.content, /> 把 X 改成 Y/);
	assert.match(messages[0].message.content, new RegExp(`${CONFIG_DIR_NAME}/goals/<name>\\.md`));
	assert.match(messages[0].message.content, /Ask exactly these five questions/);
	assert.doesNotMatch(messages[0].message.content, /\{\{/);

	await run("start missing");
	assert.match(lastNotice().message, /missing\.md does not exist/);
	await run("start Bad_Name");
	assert.match(lastNotice().message, /lowercase letters, digits and hyphens/);
	await run("start broken");
	assert.match(lastNotice().message, /broken\.md: .*`## Done` is missing.*`## Report` is missing/);

	markDone();
	await run("start demo");
	assert.match(lastNotice().message, /the check already passes/);
	assert.equal(branch.length, 0, "a goal whose check already passes never starts");

	markUndone();
	await run("start demo");
	assert.equal(branch.at(-1).data.status, "active");
	assert.deepEqual(Object.keys(branch.at(-1).data.locked), [goalFile, acceptance]);
	assert.equal(statuses.get("goal"), `🎯 demo · check failures 0/${MAX_FAILURES}`);
	const started = messages.at(-1);
	assert.equal(started.message.customType, "goal-start");
	assert.deepEqual(started.options, { triggerTurn: true });
	assert.match(started.message.content, /^\[Goal: demo\]/);
	assert.match(started.message.content, new RegExp(`Pi runs \`bash ${acceptance}\``));
	assert.match(started.message.content, /Publishing and releasing are not allowed/);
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
		assert.match(result.reason, /is locked while it runs/);
	}
	assert.equal(await toolCall("bash", { command: `cat ${acceptance}` }), undefined, "reading a locked file is allowed");
	assert.equal(await toolCall("write", { path: "src/done.ts", content: "x" }), undefined, "other files stay writable");

	const first = await settle();
	assert.equal(first.continue, true);
	assert.equal(first.entries[0].content, "keep me", "earlier settle entries are preserved");
	assert.equal(first.entries[1].customType, "goal-check");
	assert.match(first.entries[1].content, /exited 1 \(failure 1 of 3 in a row\)/);
	assert.match(first.entries[1].content, /done\.txt is missing/);
	assert.equal(statuses.get("goal"), `🎯 demo · check failures 1/${MAX_FAILURES}`);
	await settle();
	const blocked = await settle();
	assert.equal(blocked.continue, true, "a blocked goal gets one turn to report");
	assert.match(blocked.entries[1].content, /is blocked: .* failed 3 times in a row; the last run exited 1\. Stop working on the goal/);
	assert.equal(branch.at(-1).data.status, "blocked");
	assert.equal(statuses.get("goal"), "🎯 demo blocked");
	assert.equal(await settle(), undefined, "a blocked goal no longer runs the check");
	assert.equal(await toolCall("write", { path: goalFile, content: "x" }), undefined, "a blocked goal unlocks its files so the user can fix them");

	await run("resume");
	assert.equal(branch.at(-1).data.status, "active");
	assert.equal(branch.at(-1).data.failures, 0, "resume starts a fresh count");
	assert.equal(messages.at(-1).message.customType, "goal-start");

	markDone();
	assert.equal(await settle(), undefined, "a passing check lets Pi settle");
	assert.equal(branch.at(-1).data.status, "complete");
	assert.match(lastNotice().message, /Goal demo is complete/);
	assert.equal(statuses.has("goal"), false);
	await run("resume");
	assert.match(lastNotice().message, /no blocked goal to resume/);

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
} finally {
	rmSync(project, { recursive: true, force: true });
}
console.log("Goal extension tests passed");
