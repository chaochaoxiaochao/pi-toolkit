import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { history, historyOf } from "../service/history.mjs";
import { world } from "./world.mjs";

const lines = (...entries) => entries.map((entry, i) => JSON.stringify({ id: String(i + 1), parentId: i ? String(i) : null, ...entry })).join("\n");
const said = (...content) => ({ type: "message", message: { role: "assistant", content } });
const result = (toolCallId, text, more = {}) => ({ type: "message", message: { role: "toolResult", toolCallId, content: [{ type: "text", text }], ...more } });

test("what an agent was told, said and did, with the output of each tool", () => {
	const items = historyOf(lines(
		{ type: "custom_message", customType: "pi-bot", content: "任务 #1" }, { type: "custom", customType: "other", data: {} },
		said({ type: "thinking", thinking: "secret thought" }, { type: "text", text: "先看看。" }, { type: "toolCall", id: "a", name: "bash", arguments: { command: "npm test" } }, { type: "toolCall", id: "b", name: "edit", arguments: { path: "a.js" } }),
		result("b", "ok", { details: { diff: "-1\n+2" } }), result("a", "1 failed", { isError: true }),
		said({ type: "text", text: "\n[ls -la]\n", acp: { title: "ls -la", command: "ls -la", output: "total 0", status: "completed" } }, { type: "text", text: "好了。" }),
		{ type: "compaction", summary: "s" }, { type: "message", message: { role: "user", content: "再大一点" } },
	) + '\n{"half');
	assert.deepEqual(items, [
		{ kind: "told", text: "任务 #1" }, { kind: "agent", text: "先看看。" }, { kind: "tool", text: "$ npm test", output: "1 failed", failed: true }, { kind: "tool", text: "改 a.js", output: "-1\n+2", failed: false },
		{ kind: "tool", text: "$ ls -la", output: "total 0", failed: false }, { kind: "agent", text: "好了。" }, { kind: "event", text: "整理过上下文" }, { kind: "user", text: "再大一点" },
	]);
});

test("a branch that was left does not show, and a long output keeps its end", () => {
	const text = (id, parentId, words) => JSON.stringify({ id, parentId, ...said({ type: "text", text: words }) });
	assert.deepEqual(historyOf([text("1", null, "一"), text("2", "1", "走错了"), text("3", "1", "二")].join("\n")).map((item) => item.text), ["一", "二"]);
	const [, long] = historyOf(lines(said({ type: "text", text: "x" }, { type: "toolCall", id: "a", name: "bash", arguments: { command: "c" } }), result("a", `${"x".repeat(9000)}the end`)));
	assert.ok(long.output.length < 6100 && long.output.endsWith("the end"));
});

test("a finished task shows its sessions in pages and opens no terminal", async (t) => {
	const { service, dispatch, put, home } = await world(t), id = await dispatch("修登录"), partner = service.partner(service.task(id)), file = join(home, "s.jsonl");
	await assert.rejects(async () => service.phone("task.history", { id }), /没有这件事的会话记录/);
	writeFileSync(file, lines(...Array.from({ length: 130 }, (_, i) => said({ type: "text", text: `第 ${i} 句` }))));
	service.db.update("agents", partner.id, { started: 1, session_file: file });
	assert.equal(service.taskView(service.task(id)).view.history, false, "the terminal is there");
	put(id, "stopped");
	service.db.update("agents", partner.id, { state: "closed" });
	assert.deepEqual([service.taskView(service.task(id)).view.history, service.taskView(service.task(id)).view.terminal], [true, false]);
	const last = await service.phone("task.history", { id }), first = await service.phone("task.history", { id, before: last.from });
	assert.deepEqual([last.from, last.items.length, last.items.at(-1).text, first.from, first.items.length, first.items[0].text], [10, 120, "第 129 句", 0, 10, "第 0 句"]);
	assert.equal(service.agent(partner.id).state, "closed");
	await assert.rejects(async () => service.phone("task.history", { id, before: -1 }), /before/);
	assert.deepEqual((await history([file, file])).items.filter((item) => item.kind === "event").length, 0, "the join is on the page before");
});
