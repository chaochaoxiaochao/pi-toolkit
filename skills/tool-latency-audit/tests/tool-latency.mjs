import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = new URL("../scripts/tool-latency.mjs", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "pi-tool-latency-test-"));

function writeSession(path, entries) {
	writeFileSync(path, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

try {
	const sessions = join(root, "sessions");
	mkdirSync(join(sessions, "repo-a"), { recursive: true });
	mkdirSync(join(sessions, "repo-b"), { recursive: true });

	const now = Date.now();
	const repoA = "/workspace/demo-repo";
	const repoAWorktree = "/workspace/demo-repo/.worktrees/feat-x";
	const repoB = "/workspace/other-repo";

	// Session 1: repoA root with batched sequential tool calls (read + bash) and a failed bash call.
	// Note assistant message.timestamp is 12s earlier than entry.timestamp (simulating LLM generation);
	// tool latency must measure from entry.timestamp (stream end) so LLM generation is excluded.
	writeSession(join(sessions, "repo-a", "s1.jsonl"), [
		{ type: "session", version: 3, id: "s1", timestamp: new Date(now - 70_000).toISOString(), cwd: repoA },
		{
			type: "message", id: "m1", parentId: null, timestamp: new Date(now - 50_000).toISOString(),
			message: {
				role: "assistant", timestamp: now - 62_000,
				content: [
					{ type: "toolCall", id: "c1", name: "read", arguments: { path: "src/index.ts" } },
					{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "cd packages/app\nNODE_ENV=test npm test" } },
				],
			},
		},
		{
			type: "message", id: "m2", parentId: "m1", timestamp: new Date(now - 49_500).toISOString(),
			message: { role: "toolResult", toolCallId: "c1", toolName: "read", isError: false, timestamp: now - 49_500, content: [] },
		},
		{
			type: "message", id: "m3", parentId: "m2", timestamp: new Date(now - 39_500).toISOString(),
			message: { role: "toolResult", toolCallId: "c2", toolName: "bash", isError: false, timestamp: now - 39_500, content: [] },
		},
		{
			type: "message", id: "m4", parentId: "m3", timestamp: new Date(now - 35_000).toISOString(),
			message: {
				role: "assistant", timestamp: now - 35_000,
				content: [{ type: "toolCall", id: "c3", name: "bash", arguments: { command: "npm --prefix packages/app test" } }],
			},
		},
		{
			type: "message", id: "m5", parentId: "m4", timestamp: new Date(now - 31_000).toISOString(),
			message: { role: "toolResult", toolCallId: "c3", toolName: "bash", isError: true, timestamp: now - 31_000, content: [] },
		},
	]);

	// Session 2: worktree inside repoA, plus >1h idle outlier that should be skipped.
	writeSession(join(sessions, "repo-a", "s2.jsonl"), [
		{ type: "session", version: 3, id: "s2", timestamp: new Date(now - 20_000).toISOString(), cwd: repoAWorktree },
		{
			type: "message", id: "w1", parentId: null, timestamp: new Date(now - 15_000).toISOString(),
			message: {
				role: "assistant", timestamp: now - 15_000,
				content: [{ type: "toolCall", id: "w-c1", name: "bash", arguments: { command: "bash scripts/check.sh" } }],
			},
		},
		{
			type: "message", id: "w2", parentId: "w1", timestamp: new Date(now - 10_000).toISOString(),
			message: { role: "toolResult", toolCallId: "w-c1", toolName: "bash", isError: false, timestamp: now - 10_000, content: [] },
		},
		{
			type: "message", id: "w3", parentId: "w2", timestamp: new Date(now - 4_000_000).toISOString(),
			message: {
				role: "assistant", timestamp: now - 4_000_000,
				content: [{ type: "toolCall", id: "w-c2", name: "bash", arguments: { command: "echo slept" } }],
			},
		},
		{
			type: "message", id: "w4", parentId: "w3", timestamp: new Date(now - 1_000).toISOString(),
			message: { role: "toolResult", toolCallId: "w-c2", toolName: "bash", isError: false, timestamp: now - 1_000, content: [] },
		},
	]);

	// Session 3: different repo (excluded by --cwd repoA, included by --all).
	writeSession(join(sessions, "repo-b", "s3.jsonl"), [
		{ type: "session", version: 3, id: "s3", timestamp: new Date(now - 10_000).toISOString(), cwd: repoB },
		{
			type: "message", id: "o1", parentId: null, timestamp: new Date(now - 9_000).toISOString(),
			message: {
				role: "assistant", timestamp: now - 9_000,
				content: [{ type: "toolCall", id: "o-c1", name: "bash", arguments: { command: "cargo test" } }],
			},
		},
		{
			type: "message", id: "o2", parentId: "o1", timestamp: new Date(now - 1_000).toISOString(),
			message: { role: "toolResult", toolCallId: "o-c1", toolName: "bash", isError: false, timestamp: now - 1_000, content: [] },
		},
	]);

	// Filtered to repoA (includes worktree, excludes repoB)
	const filtered = JSON.parse(execFileSync("node", [script, "--sessions", sessions, "--cwd", repoA, "--days", "7", "--json"], { encoding: "utf8" }));
	assert.equal(filtered.sessionsScanned, 2);
	assert.equal(filtered.totalCalls, 4); // c1 (500ms) + c2 (10000ms) + c3 (4000ms) + w-c1 (5000ms)
	assert.equal(filtered.totalToolWaitMs, 19_500);
	assert.equal(filtered.totalErrors, 1);
	assert.equal(filtered.totalErrorWaitMs, 4_000);
	assert.equal(filtered.skippedOutliers, 1);
	assert.equal(filtered.byTool[0].name, "bash");
	assert.equal(filtered.byTool[0].totalMs, 19_000);
	assert.equal(filtered.byBash[0].name, "npm test");
	assert.equal(filtered.byBash[0].totalMs, 10_000);
	assert.equal(filtered.byBash[1].name, "bash scripts/check.sh");
	assert.equal(filtered.byBash[2].name, "npm --prefix packages/app test");
	assert.equal(filtered.byBash[2].errors, 1);
	assert.equal(filtered.slowestCalls[0].durationMs, 10_000);

	// All repositories mode includes repoB
	const all = JSON.parse(execFileSync("node", [script, "--sessions", sessions, "--all", "--days", "7", "--json"], { encoding: "utf8" }));
	assert.equal(all.sessionsScanned, 3);
	assert.equal(all.totalCalls, 5);
	assert.equal(all.totalToolWaitMs, 27_500);
	assert.ok(all.byBash.some((row) => row.name === "cargo test" && row.totalMs === 8_000));

	// Human-readable output smoke check
	const text = execFileSync("node", [script, "--sessions", sessions, "--cwd", repoA, "--days", "7"], { encoding: "utf8" });
	assert.match(text, /Top tools by total wait:/);
	assert.match(text, /Top bash command groups by total wait:/);
	assert.match(text, /npm test/);

	console.log("PASS tool-latency analyzer handles cwd/worktree filtering, batched timing, command grouping, errors, and outliers");
} finally {
	rmSync(root, { recursive: true, force: true });
}
