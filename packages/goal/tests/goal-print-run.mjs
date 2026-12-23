import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { piBinary } from "../../background-tasks/tests/runtime.mjs";

const project = mkdtempSync(join(tmpdir(), "pi-goal-run-"));
const acceptance = ".pi/goals/demo/check.sh";
const check = "test -f done.txt || { echo 'done.txt is missing'; exit 1; }\n";
try {
	writeFileSync(join(project, ".gitignore"), "*.jsonl\nagent/\n");
	mkdirSync(join(project, ".pi/goals/demo"), { recursive: true });
	writeFileSync(join(project, acceptance), check);
	writeFileSync(join(project, ".pi/goals/demo/goal.md"), `---
check: bash ${acceptance}
publish: forbidden
judge: |
  - done.txt exists.
judge_model: goal-fixture/judge
---
## Objective
Create done.txt.

## Done
- done.txt exists

## Off limits
Nothing else.

## Report
What changed.
`);
	mkdirSync(join(project, ".pi/goals/stuck"), { recursive: true });
	writeFileSync(join(project, ".pi/goals/stuck/check.sh"), 'echo check >> stuck-runs.txt\necho "$GOAL_DIR" >> copies.txt\ntouch "$(dirname "$0")/scratch"\ntest -f other.txt\n');
	writeFileSync(join(project, ".pi/goals/stuck/goal.md"), readFileSync(join(project, ".pi/goals/demo/goal.md"), "utf8").replace(acceptance, ".pi/goals/stuck/check.sh"));
	const git = (...args) => execFileSync("git", args, { cwd: project, stdio: "ignore" });
	git("init", "-q");
	git("add", "-A");
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
	const runPi = (sessionFile, prompt, tools = []) => execFileSync(piBinary, [
		"--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--offline", "--approve",
		"--session", sessionFile,
		"-e", fileURLToPath(new URL("../extensions/goal.ts", import.meta.url)),
		"-e", fileURLToPath(new URL("fixtures/provider.ts", import.meta.url)),
		...tools, "--model", "goal-fixture/deterministic", "-p", prompt,
	], { cwd: project, encoding: "utf8", timeout: 60000,
		env: { ...process.env, PI_CODING_AGENT_DIR: join(project, "agent"), PI_OFFLINE: "1" }, stdio: ["ignore", "pipe", "pipe"] });

	assert.match(runPi(join(project, "interview.jsonl"), "/goal Create done.txt"), /Nothing to do\./, "print mode waits for the interview reply");

	const sessionFile = join(project, "session.jsonl");
	const output = runPi(sessionFile, "/goal start demo", ["--tools", "bash,write"]);

	assert.match(output, /Created done\.txt\./, "the run ends with the reply after the work, not the premature claim");
	assert.equal(existsSync(join(project, "done.txt")), true);
	assert.equal(readFileSync(join(project, acceptance), "utf8"), check, "the locked acceptance test is unchanged");

	const entries = readFileSync(sessionFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
	const states = entries.filter((entry) => entry.type === "custom" && entry.customType === "goal-state").map((entry) => [entry.data.status, entry.data.failures]);
	assert.deepEqual(states, [["active", 0], ["active", 1], ["complete", 1]], "complete needs the check and the independent reviewer to pass");
	const blocked = entries.find((entry) => entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "write");
	assert.equal(blocked.message.isError, true);
	assert.match(JSON.stringify(blocked.message.content), /is locked while it runs/);
	const sentBack = entries.filter((entry) => entry.type === "custom_message" && entry.customType === "goal-check");
	assert.equal(sentBack.length, 1);
	assert.match(sentBack[0].content, /is not done \(failure 1 of 3 in a row\)\.\nReason: the check script failed: .* exited 1\.[\s\S]*done\.txt is missing/);

	rmSync(join(project, "done.txt"));
	const stuckGoal = readFileSync(join(project, ".pi/goals/stuck/goal.md"), "utf8");
	const stuckFile = join(project, "stuck.jsonl");
	assert.match(runPi(stuckFile, "/goal start stuck"), /Created done\.txt\./, "after the evaluator corrects the check, the worker finishes the goal");
	assert.equal(readFileSync(join(project, ".pi/goals/stuck/check.sh"), "utf8"), "echo check >> stuck-runs.txt\ntest -f done.txt\n", "the evaluator corrected the check");
	assert.equal(readFileSync(join(project, ".pi/goals/stuck/goal.md"), "utf8"), stuckGoal, "the evaluator cannot change goal.md");
	assert.equal(readFileSync(join(project, "stuck-runs.txt"), "utf8"), "check\ncheck\ncheck\n", "startup, the defective check, then the corrected check");
	const copies = readFileSync(join(project, "copies.txt"), "utf8").trim().split("\n");
	assert.equal(new Set(copies).size, 2);
	assert.ok(copies.every((path) => path && !existsSync(path)), "each check copy is removed");
	assert.equal(existsSync(join(project, ".pi/goals/stuck/scratch")), false, "the legacy command ran from the copy");
	const stuck = readFileSync(stuckFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
	const stuckStates = stuck.filter((entry) => entry.type === "custom" && entry.customType === "goal-state").map((entry) => [entry.data.status, entry.data.failures, entry.data.checkFixes ?? 0]);
	assert.deepEqual(stuckStates, [["active", 0, 0], ["active", 0, 1], ["complete", 0, 1]], "a corrected check is not a worker failure");
	assert.deepEqual(stuck.filter((entry) => entry.customType === "goal-verdict").map((entry) => entry.data.decision), ["fix_verify", "complete"]);
	assert.match(stuck.find((entry) => entry.customType === "goal-check").content, /corrected it \(correction 1 of 2\)[\s\S]*now tests done\.txt/);
	const logs = join(tmpdir(), "pi-goal", stuck[0].id, "stuck");
	assert.match(readFileSync(join(logs, "check.log"), "utf8"), /^\$ bash "\$GOAL_DIR\/check\.sh"\n[\s\S]*# exit 0: /, "the last round's check output stays in its log");
	assert.match(readFileSync(join(logs, "review.log"), "utf8"), /^# evaluator: [\s\S]*## Prompt\n[\s\S]*## Review\n[\s\S]*→ goal_verdict [\s\S]*## Verdict\n[\s\S]*"decision": "complete"/, "the review agent's work streams to its log");
	rmSync(join(tmpdir(), "pi-goal", stuck[0].id), { recursive: true, force: true });

	const slow = join(project, ".pi/goals/slow");
	mkdirSync(slow);
	writeFileSync(join(slow, "goal.md"), stuckGoal.replace(".pi/goals/stuck/", ".pi/goals/slow/"));
	writeFileSync(join(slow, "check.sh"), "test -f started || { touch started; exit 1; }\necho 'build exceeded 1s' >&2\nexit 124\n");
	const slowFile = join(project, "slow.jsonl");
	runPi(slowFile, "/goal start slow");
	const slowEntries = readFileSync(slowFile, "utf8").trim().split("\n").map(JSON.parse);
	const slowStates = slowEntries.filter((entry) => entry.customType === "goal-state").map((entry) => entry.data);
	assert.deepEqual(slowStates.map(({ status, lastCheck, failures }) => [status, lastCheck, failures]), [
		["active", "failed", 0], ["active", "timed_out", 0], ["complete", "passed", 0],
	], "the evaluator corrects a timed-out check without a worker failure, then Pi verifies it");
	assert.equal(slowStates[1].checkFixes, 1);
	assert.deepEqual(slowEntries.filter((entry) => entry.customType === "goal-verdict").map((entry) => entry.data.decision), ["fix_verify", "complete"]);

	const dropped = join(project, ".pi/goals/dropped");
	mkdirSync(dropped);
	writeFileSync(join(dropped, "goal.md"), stuckGoal.replace(".pi/goals/stuck/", ".pi/goals/dropped/"));
	writeFileSync(join(dropped, "check.sh"), "exit 1\n");
	const droppedFile = join(project, "dropped.jsonl");
	runPi(droppedFile, "/goal start dropped");
	const droppedEntries = readFileSync(droppedFile, "utf8").trim().split("\n").map(JSON.parse);
	const droppedLogs = join(tmpdir(), "pi-goal", droppedEntries[0].id);
	assert.equal(readFileSync(join(droppedLogs, "dropped/review.log"), "utf8").match(/→ write /g)?.length, 3, "the evaluator did change the check files");
	rmSync(droppedLogs, { recursive: true, force: true });
	assert.equal(readFileSync(join(dropped, "check.sh"), "utf8"), "exit 1\n", "edits without a verdict are undone");
	assert.equal(existsSync(join(dropped, "extra.sh")), false, "a file created without a verdict is removed");
	const droppedState = droppedEntries.filter((entry) => entry.customType === "goal-state").at(-1).data;
	assert.equal(droppedState.status, "blocked");
	assert.match(droppedState.reason, /missing_verdict/, "the real reason is shown, not a changed lock");

	const template = readFileSync(join(project, ".pi/goals/demo/goal.md"), "utf8")
		.replace(acceptance, ".pi/goals/review/check.sh");
	mkdirSync(join(project, ".pi/goals/review"));
	writeFileSync(join(project, ".pi/goals/review/check.sh"), check);
	for (const name of ["review", "defective", "silent", "invalid"]) {
		rmSync(join(project, "done.txt"), { force: true });
		writeFileSync(join(project, name === "review" ? ".pi/goals/review/goal.md" : `.pi/goals/${name}.md`), template);
		const file = join(project, `${name}.jsonl`);
		runPi(file, `/goal start ${name}`);
		const records = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
		const state = records.filter((entry) => entry.customType === "goal-state").at(-1)?.data;
		const verdicts = records.filter((entry) => entry.customType === "goal-verdict").map((entry) => entry.data);
		assert.equal(state?.status, name === "review" ? "complete" : "blocked", `${name}: ${JSON.stringify(state)}`);
		if (name === "review") {
			assert.deepEqual(verdicts.map((item) => item.decision), ["continue", "complete"]);
			assert.notEqual(verdicts[0].attemptId, verdicts[1].attemptId);
		} else if (name === "defective") {
			assert.match(state.reason, /^blocked: The check is wrong and only the user can correct it/, "a lone goal file cannot be corrected, so the evaluator hands it to the user");
			assert.equal(state.failures, 0);
		} else {
			assert.match(state.reason, /missing_verdict/);
			assert.deepEqual(verdicts, []);
		}
	}
} finally {
	rmSync(project, { recursive: true, force: true });
}
console.log("Goal print-mode run passed");
