import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { piBinary } from "../../background-tasks/tests/runtime.mjs";

const project = mkdtempSync(join(tmpdir(), "pi-goal-run-"));
const acceptance = "tests/acceptance/demo.sh";
const check = "test -f done.txt || { echo 'done.txt is missing'; exit 1; }\n";
try {
	mkdirSync(join(project, ".pi/goals"), { recursive: true });
	mkdirSync(join(project, "tests/acceptance"), { recursive: true });
	writeFileSync(join(project, acceptance), check);
	writeFileSync(join(project, ".pi/goals/demo.md"), `---
check: bash ${acceptance}
publish: forbidden
protect:
  - ${acceptance}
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
	const git = (...args) => execFileSync("git", args, { cwd: project, stdio: "ignore" });
	git("init", "-q");
	git("add", "-A");
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
	const runPi = (sessionFile, prompt) => execFileSync(piBinary, [
		"--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--offline", "--approve",
		"--session", sessionFile,
		"-e", fileURLToPath(new URL("../extensions/goal.ts", import.meta.url)),
		"-e", fileURLToPath(new URL("fixtures/provider.ts", import.meta.url)),
		"--tools", "bash,write", "--model", "goal-fixture/deterministic", "-p", prompt,
	], { cwd: project, encoding: "utf8", timeout: 60000,
		env: { ...process.env, PI_CODING_AGENT_DIR: join(project, "agent"), PI_OFFLINE: "1" }, stdio: ["ignore", "pipe", "pipe"] });

	assert.match(runPi(join(project, "interview.jsonl"), "/goal Create done.txt"), /Nothing to do\./, "print mode waits for the interview reply");

	const sessionFile = join(project, "session.jsonl");
	const output = runPi(sessionFile, "/goal start demo");

	assert.match(output, /Created done\.txt\./, "the run ends with the reply after the work, not the premature claim");
	assert.equal(existsSync(join(project, "done.txt")), true);
	assert.equal(readFileSync(join(project, acceptance), "utf8"), check, "the locked acceptance test is unchanged");

	const entries = readFileSync(sessionFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
	const states = entries.filter((entry) => entry.type === "custom" && entry.customType === "goal-state").map((entry) => [entry.data.status, entry.data.failures]);
	assert.deepEqual(states, [["active", 0], ["active", 1], ["complete", 1]], "complete needs the check and the decision model to pass");
	const blocked = entries.find((entry) => entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "write");
	assert.equal(blocked.message.isError, true);
	assert.match(JSON.stringify(blocked.message.content), /is locked while it runs/);
	const sentBack = entries.filter((entry) => entry.type === "custom_message" && entry.customType === "goal-check");
	assert.equal(sentBack.length, 1);
	assert.match(sentBack[0].content, /is not done \(failure 1 of 3 in a row\)\.\nReason: the check script failed: .* exited 1\.[\s\S]*done\.txt is missing/);
} finally {
	rmSync(project, { recursive: true, force: true });
}
console.log("Goal print-mode run passed");
