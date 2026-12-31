// One table says how a task moves, and the phone only shows what the service works out from it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { modelTrouble } from "../service/texts.mjs";
import { isLive, look, next, summary, TABLE } from "../service/states.mjs";
import { world } from "./world.mjs";

test("every state can be reached, ends stay ended, and the rest of the table refuses", () => {
	const states = Object.keys(TABLE), reached = new Set(["queued"]);
	for (const before of states) for (const [event, to] of Object.entries(TABLE[before])) { assert.ok(states.includes(to), `${before} ${event}`); reached.add(to); }
	assert.deepEqual([...reached].sort(), [...states].sort());
	assert.deepEqual(states.filter((state) => !isLive(state)), ["done", "merged", "stopped"]);
	for (const [state, event] of [["merged", "assign"], ["done", "report"], ["stopped", "start"], ["queued", "pass"], ["running", "toString"], ["nowhere", "stop"]]) assert.throws(() => next(state, event), /不能发生/);
});

test("nothing else writes a task's state", async (t) => {
	const dir = fileURLToPath(new URL("../service/", import.meta.url));
	const writes = readdirSync(dir).flatMap((name) => readFileSync(`${dir}${name}`, "utf8").split("\n").filter((line) => /UPDATE tasks SET[^"]*\bstatus=|update\("tasks",[^)]*\bstatus\b/.test(line)).map((line) => line.trim()));
	assert.equal(writes.length, 1, `only move(): ${writes.join("\n")}`);
	const { service, dispatch } = await world(t), id = await dispatch("x");
	assert.throws(() => service.setTask(id, { status: "merged" }), /move/);
});

test("names, colours and the one line", () => {
	assert.deepEqual(look("unconfirmed"), { name: "卡住了", tone: "red" });
	assert.equal(look("awaiting_merge", { merging: true }).name, "正在合入");
	assert.equal(look("awaiting_user", { answered: true }).tone, "blue");
	assert.deepEqual(summary([]), { line: "现在没在做事", mood: "idle" });
	assert.deepEqual(summary(["running", "running", "awaiting_user", "unconfirmed", "queued"].map((state) => look(state))), { line: "1 件卡住了 · 1 件在等你 · 2 件在做 · 1 件在排队", mood: "ask" });
});

test("a retry and an answered command go back to where the task was, unless it went on", async (t) => {
	const { service, dispatch, status } = await world(t), id = await dispatch("x"), task = () => service.task(id), partner = service.partner(task());
	service.send(partner, "go", id);
	service.modelError(partner, "quota");
	assert.equal(status(id), "awaiting_user");
	service.answer({ id: service.pending(task(), "choice")[0].id, option: "retry" });
	assert.equal(status(id), "running");
	void service.confirm(partner, { command: "git push", cwd: "/x", danger: "推送", key: "1" });
	void service.confirm(partner, { command: "rm -rf y", cwd: "/x", danger: "删除", key: "2" });
	const [push, remove] = service.pending(task(), "confirm");
	service.answer({ id: push.id, option: "deny" });
	assert.equal(status(id), "awaiting_user", "the other card still waits");
	service.stopTask(task());
	assert.equal(status(id), "stopped");
	assert.throws(() => service.answer({ id: remove.id, option: "deny" }), /已经定了/);
});

test("the phone gets words and steps, not reasons to work something out", async (t) => {
	const { service, dispatch, put, tool } = await world(t), id = await dispatch("修登录"), partner = () => service.partner(service.task(id));
	const view = () => service.taskView(service.task(id)).view, overview = () => service.phone("bot.overview", {}), steps = () => view().plan.map(({ name, state }) => name + (state && `:${state}`));
	assert.equal(view().words, "刚开始");
	assert.deepEqual(view().plan.map((step) => step.state), ["now", "", "", ""].slice(0, view().plan.length), "it starts at the first step, so that the bar never goes back once the agent names its steps");
	service.links.set(partner().id, { peer: { notify() {} } });
	await service.fromAgent(partner(), "plan", { steps: ["找页面", "改颜色", "测试"], at: 1 });
	assert.deepEqual(steps(), ["找页面:done", "改颜色:now", "测试", "合入"]);
	assert.equal(view().words, "在改颜色");
	service.accept(partner(), "q", "ask", { question: "默认哪个？", options: [{ label: "甲", detail: "一" }, { label: "乙", detail: "二" }], recommended: "乙", reason: "先定" });
	assert.deepEqual([steps()[1], view().tone, (await overview()).mood], ["改颜色:wait", "amber", "ask"]);
	await service.phone("task.message", { id, text: "快点" });
	assert.equal(service.pending(service.task(id), "choice").length, 1);
	await service.phone("decision.answer", { id: service.pending(service.task(id), "choice")[0].id, option: "option-1" });
	service.stuck(service.task(id), "它停下了，没说做没做完");
	assert.deepEqual([view().name, view().words, (await overview()).line], ["卡住了", "它停下了，没说做没做完", "1 件卡住了"]);
	service.db.run("UPDATE outbox SET state='done'");
	put(id, "reviewing");
	service.db.update("tasks", id, { diff: { files: 1, added: 2, removed: 0 } });
	const report = service.db.insert("reports", { task_id: id, agent_id: 1, attempt_id: "r", kind: "report", payload: { status: "done", headline: "登录好了", summary: "x", points: ["a"] }, evidence: { diff: { files: 1, added: 2, removed: 0 } }, state: "waiting", created_at: 5 });
	await tool("task_judge", { task: id, report, verdict: "pass", reason: "" });
	const [card] = (await overview()).cards;
	assert.deepEqual([card.kind, card.headline, card.points, card.notes, card.outcome], ["merge", "登录好了", ["a"], ["没找人审查", "没有自动检查"], null]);
	assert.deepEqual((await overview()).waiting.map(({ target, title, text }) => [target, title, text]), [[`card-${report}`, "修登录 · shop", "做好了，等你合入 main"]]);
	assert.equal(steps().at(-1), "合入:wait");
	service.requestMerge(id);
	assert.deepEqual([view().words, view().tone, (await overview()).waiting.length], ["在合入", "blue", 0]);
	await service.phone("task.stop", { id });
	assert.equal((await overview()).cards[0].outcome, "stopped");
});

test("the clock runs only while somebody works on it", async (t) => {
	const { service, dispatch } = await world(t), now = Date.now;
	t.after(() => { Date.now = now; });
	let at = now(); Date.now = () => at;
	const id = await dispatch("计时"), clock = () => service.taskView(service.task(id)).clock;
	at += 60_000;
	assert.deepEqual(clock(), { worked: 0, since: at - 60_000 });
	service.accept(service.partner(service.task(id)), "q", "ask", { question: "?", options: ["a", "b"], recommended: "a", reason: "r" });
	at += 3_600_000;
	assert.deepEqual(clock(), { worked: 60_000, since: null }, "waiting for the user does not count");
	await service.phone("decision.answer", { id: service.pending(service.task(id), "choice")[0].id, option: "option-1" });
	at += 30_000;
	await service.phone("task.stop", { id });
	assert.deepEqual(clock(), { worked: 90_000, since: null });
});
test("a model error reaches the phone as something to do, never as the provider wrote it", async (t) => {
	const cases = {
		"Unknown provider: unknown": /没准备好/, "Unknown model": /没准备好/, "ChatGPT 账号池暂时都不可用（…b41c：约 34 分钟后恢复）。可用 /codex_pool status 查看，#1 (me@example.invalid)。": /^模型额度用完了，约 34 分钟后恢复/,
		"429 usage limit reached": /额度/, "401 Unauthorized: token expired": /重新登录/, "fetch failed ECONNRESET": /连不上/, "weird {json}": /出错了/,
	};
	for (const [raw, words] of Object.entries(cases)) { assert.match(modelTrouble(raw), words, raw); assert.doesNotMatch(modelTrouble(raw), /unknown|codex_pool|@|\{|4\d\d/i); }
	const { service, dispatch } = await world(t), id = await dispatch("x"), partner = service.partner(service.task(id));
	service.send(partner, "go", id);
	service.modelError(partner, "Unknown provider: unknown");
	const [card] = service.pending(service.task(id), "choice");
	assert.doesNotMatch(JSON.stringify([card.question, card.reason, service.task(id).notice]), /unknown/i);
});
