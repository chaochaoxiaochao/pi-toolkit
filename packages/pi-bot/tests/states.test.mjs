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
	const writes = readdirSync(dir).flatMap((name) => readFileSync(`${dir}${name}`, "utf8").split("\n").filter((line) => /UPDATE tasks SET[^"]*\bstatus=|"tasks",[^)]*\bstatus\b/.test(line)).map((line) => line.trim()));
	assert.equal(writes.length, 1, `only move(): ${writes.join("\n")}`);
	const { service, dispatch } = await world(t), id = await dispatch("x");
	assert.throws(() => service.setTask(id, { status: "merged" }), /move/);
});

test("names, colours, faces and the one line", () => {
	assert.deepEqual(look("unconfirmed"), { name: "出问题了", tone: "red", face: "trouble" });
	assert.equal(look("awaiting_merge", { merging: true }).name, "正在合入");
	assert.equal(look("awaiting_user", { answered: true }).tone, "blue");
	assert.deepEqual(summary([]), { line: "现在没有任务", mood: "idle" });
	assert.deepEqual(summary(["running", "running", "awaiting_user", "unconfirmed", "queued"].map((state) => look(state))), { line: "1 个出问题 · 1 个等你 · 2 个进行中 · 1 个排队", mood: "trouble" });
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

test("the phone gets words, not reasons to work something out", async (t) => {
	const { service, dispatch, put, repo } = await world(t), id = await dispatch("修登录");
	const view = () => service.taskView(service.task(id)).view, overview = () => service.phone("bot.overview", {});
	assert.equal(view().words, "伙伴正在干活");
	service.stuck(service.task(id), "伙伴停下了，没说做没做完");
	assert.deepEqual([view().name, view().words, view().track], ["出问题了", "不确定做没做完", []]);
	assert.equal((await overview()).line, "1 个出问题");
	put(id, "awaiting_merge");
	service.db.update("tasks", id, { diff: { files: 1, added: 2, removed: 0 } });
	service.db.insert("reports", { task_id: id, agent_id: 1, phase: 0, attempt_id: "r", kind: "report", payload: { summary: "x" }, state: "handled", created_at: 5 });
	assert.deepEqual(view().notes, ["没审查", "没有自动检查"]);
	assert.deepEqual((await overview()).waiting.map(({ target, title, text }) => [target, title, text]), [[`merge-${id}`, "修登录 · shop", "等你合入 main"]]);
	service.requestMerge(id);
	assert.deepEqual([view().name, view().tone, (await overview()).waiting.length], ["正在合入", "blue", 0]);
	assert.ok(repo);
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
