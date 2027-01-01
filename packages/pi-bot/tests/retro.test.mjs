import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { keepPrompts } from "../service/prompts.mjs";
import { world } from "./world.mjs";

const script = fileURLToPath(new URL("../skills/bot-retro/scripts/retro.mjs", import.meta.url));

test("every version of the prompts is kept once, with the time it began", async (t) => {
	const { home } = await world(t), file = join(home, "bot.md"), log = () => readFileSync(join(home, "prompts", "log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
	writeFileSync(file, "one"); const one = keepPrompts(home, [file], 1);
	assert.equal(keepPrompts(home, [file], 2), one);
	writeFileSync(file, "two"); const two = keepPrompts(home, [file], 3);
	writeFileSync(file, "one"); keepPrompts(home, [file], 4);
	assert.deepEqual(log(), [{ at: 1, version: one }, { at: 3, version: two }, { at: 4, version: one }]);
	assert.equal(readFileSync(join(home, "prompts", two, "bot.md"), "utf8"), "two");
	assert.match(keepPrompts(join(home, "real")), /^[0-9a-f]{10}$/, "its own files are all there");
	assert.equal(readdirSync(join(home, "real", "prompts")).length, 2);
});

test("a look back counts what went wrong, puts the worst first and changes nothing", async (t) => {
	const { service, home, dispatch, put } = await world(t), bot = service.home, good = await dispatch("顺利"), bad = await dispatch("不顺"), file = join(home, "s.jsonl"), agent = service.partner(service.task(bad));
	const call = { type: "toolCall", name: "bash", arguments: { command: "x" } }, line = (at, message) => JSON.stringify({ type: "message", timestamp: new Date(at).toISOString(), message });
	writeFileSync(file, [line(agent.created_at - 5000, { role: "assistant", content: [call], usage: { totalTokens: 9999 } }), line(agent.created_at + 1, { role: "assistant", content: [call, call, { type: "text", text: "[ls]", acp: { title: "ls", command: "ls", status: "failed" } }], usage: { totalTokens: 70, input: 50, output: 20 } }), line(agent.created_at + 2, { role: "toolResult", isError: true, content: [] }), "{half"].join("\n"));
	service.db.update("agents", agent.id, { started: 1, session_file: file });
	service.accept(agent, "r", "report", { status: "partial", headline: "一半", summary: "s" });
	service.giveBack(service.task(bad), "少了一页");
	service.accept(agent, "q", "ask", { question: "哪种？", options: ["甲", "乙"], recommended: "甲", reason: "r" });
	service.answer({ id: service.pending(service.task(bad), "choice")[0].id, option: "option-2" });
	put(good, "done"); put(bad, "done");
	const { task: next } = await service.phone("task.message", { id: bad, text: "再大一点" });
	mkdirSync(join(bot, "prompts"), { recursive: true }); writeFileSync(join(bot, "prompts", "log.jsonl"), '{"at":1,"version":"v1"}\n');
	const run = (...args) => execFileSync(process.execPath, [script, "--home", bot, ...args], { encoding: "utf8" }), before = statSync(join(bot, "ledger.db")).mtimeMs;
	const { tasks } = JSON.parse(run("--json"));
	assert.deepEqual(tasks.map(({ title }) => title), ["不顺", "顺利"]);
	const { ids, rounds, returned, asked, unfinished, calls, errors, repeated, peak, version } = tasks[0];
	assert.deepEqual({ ids, rounds, returned, asked, unfinished, calls, errors, repeated, peak, version }, { ids: [bad, next], rounds: 2, returned: 1, asked: 1, unfinished: 1, calls: 3, errors: 2, repeated: 1, peak: 70, version: "v1" }, "what the copy brought along does not count");
	assert.match(run(), /\| 不顺 \|/);
	const story = run("--task", "不顺");
	for (const words of ["partial: 一半", "退回：少了一页", "哪种？", "answer: 乙", "再大一点", file]) assert.ok(story.includes(words), words);
	assert.throws(() => execFileSync(process.execPath, [script, "--home", bot, "--task", "没有"], { stdio: "pipe" }), /No task/);
	assert.equal(statSync(join(bot, "ledger.db")).mtimeMs, before);
});
