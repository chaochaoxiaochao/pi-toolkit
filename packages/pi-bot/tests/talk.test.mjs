import assert from "node:assert/strict";
import test from "node:test";
import { retracted } from "../service/texts.mjs";
import { world } from "./world.mjs";

test("the page of a task shows what the bot told its agent and what came back", async (t) => {
	const { service, dispatch, tool } = await world(t), id = await dispatch("修登录"), partner = () => service.partner(service.task(id));
	const talk = async () => (await service.phone("chat.list", { task: id })).talk, kinds = async () => (await talk()).map((item) => `${item.side}:${item.kind}`);
	service.links.set(partner().id, { peer: { notify() {} } });
	assert.ok((await kinds()).includes("bot:dispatch"));
	assert.deepEqual((await kinds()).filter((kind) => /user|dispatch/.test(kind)), ["user:user", "bot:dispatch"], "first the user's words, then what the bot made of them");
	service.log(id, "agent", "[File ../a.json]\n\n\n[ls -la]\n\n\n好了。\n\n\n[mkdir x"); service.log(id, "agent", "[MCP Tool task_plan]");
	assert.deepEqual((await talk()).filter((item) => item.kind === "agent").map((item) => item.text), ["好了。"], "tool lines stored by an earlier version are gone");
	assert.match((await talk()).find((item) => item.kind === "dispatch").full, /task_report/, "the text as it was sent");
	for (const at of [0, 0, 1]) await service.fromAgent(partner(), "plan", { steps: ["找页面", "改颜色"], at });
	assert.deepEqual((await talk()).filter((item) => item.kind === "plan").map(({ steps, step }) => [steps.length, step]), [[2, 0], [2, 1]], "the same step twice is one line");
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
	service.db.run("UPDATE outbox SET state='done' WHERE task_id=?", id);
	report("r2", "第二次");
	service.db.run("UPDATE reports SET state='waiting' WHERE attempt_id='r2'"); // the service has looked at it, now the bot does
	await tool("task_judge", { task: id, report: service.waitingReport(service.task(id)).id, verdict: "pass", reason: "两页都改了，测试也过了" });
	assert.equal((await talk()).find((item) => item.kind === "pass").reason, "两页都改了，测试也过了", "why it passed can be read");
});

test("a plan is told once; progress keeps it, and finished steps keep their names", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("修登录"), partner = service.partner(service.task(id));
	const say = (params) => service.fromAgent(partner, "plan", params), plans = async () => (await service.phone("chat.list", { task: id })).talk.filter((item) => item.kind === "plan").map(({ how, step, note, steps }) => [how, step, note, steps.join()]);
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

test("steps stand where they were told, between the other things that were said", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("修登录"), partner = service.partner(service.task(id)), began = Date.now() - 1000;
	service.links.set(partner.id, { peer: { notify() {} } });
	await service.fromAgent(partner, "plan", { steps: ["看", "改"], at: 0 });
	await service.fromAgent(partner, "plan", { at: 1, note: "看完了" });
	service.log(id, "agent", "快好了");
	service.db.all("SELECT id FROM says WHERE task_id=? ORDER BY id", id).forEach((row, i) => service.db.update("says", row.id, { at: Date.now() + i }));
	const { talk } = await service.phone("chat.list", { task: id });
	assert.ok(talk.every((item) => item.at > began), "every time is a time");
	assert.deepEqual(talk.filter((item) => ["user", "plan", "agent"].includes(item.kind)).map((item) => item.kind), ["user", "plan", "plan", "agent"]);
	assert.ok(talk.findIndex((item) => item.kind === "dispatch") < talk.findIndex((item) => item.kind === "plan"));
});
