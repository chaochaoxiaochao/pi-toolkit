import assert from "node:assert/strict";
import { test } from "node:test";

// This test file runs in its own process. Configure the cap before loading the extension.
process.env.PI_BACKGROUND_MAX_TIMEOUT_SECONDS = "14400";
const { backgroundTimeoutCap } = await import("../src/background-tasks.ts");
const { default: register } = await import("../extensions/background-tasks.ts");
const { fixture } = await import("./helpers.mjs");

test("invalid caps and overflowing Node timers fall back to two hours", () => {
	for (const value of [undefined, "", "0", "7199", "7200.5", "4h", "Infinity", "2147484"]) {
		assert.equal(backgroundTimeoutCap(value), 7200);
	}
	assert.equal(backgroundTimeoutCap("2147483"), 2147483);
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
