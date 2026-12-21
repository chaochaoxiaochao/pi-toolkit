import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishReport, readReport, registerAgentReport } from "../src/agent-report/index.ts";

const directory = mkdtempSync(join(tmpdir(), "core-report-"));
const attempt = { attemptId: "a", reportPath: join(directory, "report.json"), reminderPath: join(directory, "reminded") };
const report = { attemptId: "a", summary: "ok" };
let tool, settle;
function load() {
	registerAgentReport({
		registerTool(value) { tool = value; },
		on(name, handler) { assert.equal(name, "agent_before_settle"); settle = handler; },
	}, {
		async execute() { return { details: publishReport("test", attempt.reportPath, report) }; },
	}, {
		attempt: () => attempt,
		validate(record) { assert.equal(record.summary, "ok"); },
		reminder: { customType: "test", content: "submit" },
		onMissing() { return "missing"; },
		onError() { return "error"; },
	});
}
try {
	load();
	const event = { outcome: "completed", entries: [] };
	assert.equal(settle({ outcome: "aborted" }), undefined);
	assert.equal(settle({ outcome: "error" }), "error");
	assert.equal(settle(event).continue, true);
	load();
	assert.equal(settle(event), "missing");
	const result = await tool.execute();
	assert.equal(result.terminate, true);
	assert.deepEqual(await tool.execute(), result);
	assert.throws(() => publishReport("test", attempt.reportPath, { ...report, summary: "no" }), /Conflicting/);
	assert.throws(() => readReport({ ...attempt, attemptId: "b" }), /attempt ID/);
	assert.equal(settle(event), undefined);
} finally {
	rmSync(directory, { recursive: true, force: true });
}
console.log("PASS agent report");
