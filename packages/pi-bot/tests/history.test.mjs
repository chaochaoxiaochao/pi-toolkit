import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { history, historyOf } from "../service/history.mjs";
import { retracted } from "../service/texts.mjs";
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

test("the page of a task shows what the bot told its agent and what came back", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("修登录"), partner = () => service.partner(service.task(id));
	const talk = async () => (await service.phone("chat.list", { task: id })).talk, kinds = async () => (await talk()).map((item) => `${item.side}:${item.kind}`);
	service.links.set(partner().id, { peer: { notify() {} } });
	assert.ok((await kinds()).includes("bot:dispatch"));
	assert.deepEqual((await kinds()).filter((kind) => /user|dispatch/.test(kind)), ["user:user", "bot:dispatch"], "first the user's words, then what the bot made of them");
	service.log(id, "agent", "[File ../a.json]\n\n\n[ls -la]\n\n\n好了。\n\n\n[mkdir x"); service.log(id, "agent", "[MCP Tool task_plan]");
	assert.deepEqual((await talk()).filter((item) => item.kind === "agent").map((item) => item.text), ["好了。"], "tool lines stored by an earlier version are gone");
	assert.match((await talk()).find((item) => item.kind === "dispatch").full, /task_report/, "the text as it was sent");
	for (const at of [0, 0, 1]) await service.fromAgent(partner(), "plan", { steps: ["找页面", "改颜色"], at });
	assert.deepEqual((await talk()).filter((item) => item.kind === "plan").map(({ steps, at }) => [steps.length, at]), [[2, 0], [2, 1]], "the same step twice is one line");
	assert.ok(!(await service.phone("chat.list", { task: id })).log.some((item) => item.kind === "plan"), "an older app gets nothing it cannot show");
	service.accept(partner(), "q", "ask", { question: "默认哪个？", options: [{ label: "甲", detail: "一" }, { label: "乙", detail: "二" }], recommended: "乙", reason: "先定" });
	service.answer({ id: service.pending(service.task(id), "choice")[0].id, option: "option-1" });
	assert.equal((await talk()).filter((item) => item.text?.includes("用户决定了")).length, 0, "the answer stands on its card");
	service.send(partner(), retracted("背景再深一点"), id, null, { must: true }); service.log(id, "event", "这句不算这件事的：背景再深一点");
	assert.equal((await talk()).filter((item) => item.text?.includes("背景再深一点")).length, 1, "words that were taken back are told once");
	service.db.run("UPDATE outbox SET state='done' WHERE task_id=?", id);
	const report = (key, headline) => service.accept(partner(), key, "report", { status: "done", headline, summary: "s", points: ["p"], verification: "跑了 npm test", deviations: "" });
	report("r1", "第一次");
	const first = (await talk()).at(-1);
	assert.deepEqual([first.side, first.kind, first.report.headline, first.report.verification, first.card], ["agent", "report", "第一次", "跑了 npm test", null]);
	service.giveBack(service.task(id), "少了一页");
	const all = await talk(), back = all.find((item) => item.kind === "return");
	assert.deepEqual([back.side, back.text], ["bot", "少了一页"]);
	assert.ok(all.some((item) => item.report?.headline === "第一次" && !item.checking), "a report that was sent back stays to be read");
	assert.deepEqual([...all].sort((a, b) => a.at - b.at).map((item) => item.id), all.map((item) => item.id));
});

test("a plan is told once; progress keeps it, and finished steps keep their names", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("修登录"), partner = service.partner(service.task(id));
	const say = (params) => service.fromAgent(partner, "plan", params), plans = async () => (await service.phone("chat.list", { task: id })).talk.filter((item) => item.kind === "plan").map(({ how, at, note, steps }) => [how, at, note, steps.join()]);
	service.links.set(partner.id, { peer: { notify() {} } });
	await say({ at: 1, note: "没有计划" });
	assert.deepEqual(await plans(), [], "progress without a plan says nothing");
	await say({ steps: ["找页面", "改颜色", "测试"], at: 0 });
	await say({ at: 1, note: "一共 12 个页面" });
	await say({ at: 1 });
	// It words the finished step differently and really changes the last one.
	await say({ steps: ["查找页面", "改颜色", "截图看"], at: 2, note: "颜色改完了" });
	assert.deepEqual(await plans(), [["new", 0, "", "找页面,改颜色,测试"], ["step", 1, "一共 12 个页面", "找页面,改颜色,测试"], ["changed", 2, "颜色改完了", "找页面,改颜色,截图看"]]);
	await say({ at: 3, note: "都对" }); await say({ at: 3 });
	assert.deepEqual((await plans()).slice(3), [["step", 3, "都对", "找页面,改颜色,截图看"]], "the last step can be over too, and is told once");
	const view = service.taskView(service.task(id)).view.plan;
	assert.deepEqual(view.slice(0, 3).map(({ name, state }) => name + ":" + state), ["找页面:done", "改颜色:done", "截图看:now"]);
});
