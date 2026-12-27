import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// Isolate the agent directory before loading the extension in this test process.
const agentDir = mkdtempSync(join(tmpdir(), "pi-bg-settings-"));
after(() => rmSync(agentDir, { recursive: true, force: true }));
process.env.PI_CODING_AGENT_DIR = agentDir;
writeFileSync(join(agentDir, "background-tasks.json"), JSON.stringify({ maxTimeout: 14400 }));
const { readTimeoutCap } = await import("../src/background-tasks.ts");
const { default: register } = await import("../extensions/background-tasks.ts");
const { fixture } = await import("./helpers.mjs");

test("missing, malformed and unsafe settings fall back to two hours", () => {
	const dir = mkdtempSync(join(agentDir, "cases-"));
	const file = join(dir, "background-tasks.json");
	assert.equal(readTimeoutCap(dir), 7200);
	writeFileSync(file, "{");
	assert.equal(readTimeoutCap(dir), 7200);
	for (const maxTimeout of [undefined, null, 0, 7199, 7200.5, "14400", 2147484]) {
		writeFileSync(file, JSON.stringify({ maxTimeout }));
		assert.equal(readTimeoutCap(dir), 7200);
	}
	writeFileSync(file, JSON.stringify({ maxTimeout: 2147483 }));
	assert.equal(readTimeoutCap(dir), 2147483);
});

test("bash advertises and enforces the configured cap without changing the default", async () => {
	const tools = new Map();
	register({ on() {}, registerShortcut() {}, registerTool(tool) { tools.set(tool.name, tool); } });
	const bash = tools.get("bash");
	assert.match(bash.description, /max 14400s/);
	assert.match(bash.parameters.properties.timeout.description, /1–14400/);
	const f = fixture();
	try {
		assert.equal(f.tasks.start({ command: "short" }, f.root).timeout, 1800);
		assert.equal(f.tasks.start({ command: "long", timeout: 14400 }, f.root).timeout, 14400);
		assert.throws(() => f.tasks.start({ command: "too long", timeout: 14401 }, f.root), /1 to 14400/);
	} finally { await f.close(); }
});
