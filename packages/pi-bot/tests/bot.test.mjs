// The bot's conversation on pi-durable with a scripted model: once per message, order, failure, compaction.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { Bot, openaiCache12h } from "../service/bot.mjs";

async function ready(t, answer) {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-durable-")), requests = [], calls = [];
	const faux = fauxProvider({ provider: "faux", models: [{ id: "one", contextWindow: 200_000 }] }), models = createModels();
	models.setProvider(faux.provider);
	const next = (context, options) => {
		faux.appendResponses([next]);
		const said = context.messages.filter((message) => message.role === "user").map((message) => typeof message.content === "string" ? message.content : message.content.map((part) => part.text).join(""));
		requests.push({ last: said.at(-1), said, session: options.sessionId, text: JSON.stringify(context) });
		return answer(requests.at(-1), context.messages.at(-1));
	};
	faux.setResponses([next]);
	const open = () => Bot.open({
		file: join(home, "c.db"), config: { model: "faux/one", thinking: "off" }, pi: { models, readOnlyTools: [] }, persona: { read: (name) => `FILE-${name}` },
		host: { tool: async (call) => { calls.push(call); return "ok"; }, changed() {} },
	});
	let bot = await open();
	t.after(async () => { await bot.close(); rmSync(home, { recursive: true, force: true }); });
	return { get bot() { return bot; }, reopen: async () => { await bot.close(); bot = await open(); }, home, requests, calls };
}
const plain = ({ last }) => fauxAssistantMessage(`re: ${last}`);

test("a message is answered once, also after the service starts again; the file is private", async (t) => {
	const w = await ready(t, plain), message = { id: 1, kind: "said", text: "hello" };
	assert.equal(await w.bot.answered(await w.bot.say(w.bot.main, message)), undefined);
	const { id } = w.bot.main;
	await w.reopen();
	await w.bot.answered(await w.bot.say(w.bot.main, message));
	assert.equal(w.bot.main.id, id);
	assert.deepEqual((await w.bot.messages(id, 50)).map(({ role, text }) => [role, text]), [["user", "hello"], ["assistant", "re: hello"]]);
	assert.equal(w.requests.length, 1);
	assert.equal(statSync(join(w.home, "c.db")).mode & 0o077, 0);
	for (const name of ["SOUL.md", "USER.md", "AGENTS.md"]) assert.match(w.requests[0].text, new RegExp(`FILE-${name}`));
});

test("a tool learns what the bot is at; words about a report are not for the user, a card is", async (t) => {
	const w = await ready(t, ({ last }, message) => message.role === "toolResult" ? fauxAssistantMessage(`done ${last}`) : fauxAssistantMessage([fauxToolCall("task_list", {})], { stopReason: "toolUse" }));
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "wake", text: "report", taskId: 7, quiet: true }));
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 2, kind: "said", text: "hi\n——\nlist", words: "hi" }));
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 3, kind: "wake", text: "as new", message: 2 }));
	assert.deepEqual(w.calls.map(({ spoke, tasks, said, message }) => [spoke, tasks, said, message]), [[false, [7], undefined, undefined], [true, [], "hi", 2], [false, [], undefined, 2]]);
	assert.notEqual(w.calls[0].key, w.calls[1].key);
	assert.deepEqual((await w.bot.messages(w.bot.main.id, 50)).map(({ text }) => text), ["hi", "done hi\n——\nlist", "done as new"]);
	const count = w.requests.length;
	await w.bot.say(w.bot.main, { id: 4, kind: "note", text: "FYI" });
	await w.bot.say(w.bot.main, { id: 5, kind: "answered", text: "told", words: "甲" });
	assert.equal(w.requests.length, count, "neither asks for an answer");
	assert.equal((await w.bot.messages(w.bot.main.id, 50)).at(-1).text, "甲");
});

test("two messages at once are two answers, so that one never slips into the other", async (t) => {
	const w = await ready(t, plain);
	await Promise.all((await Promise.all([[1, "A"], [2, "B"]].map(([id, text]) => w.bot.say(w.bot.main, { id, kind: "said", text })))).map((submission) => w.bot.answered(submission)));
	assert.deepEqual((await w.bot.messages(w.bot.main.id, 50)).map(({ text }) => text), ["A", "re: A", "B", "re: B"]);
});
test("words that got no answer stay marked until they get one, whatever is said meanwhile, also after a restart", async (t) => {
	let broken = true;
	const w = await ready(t, (request) => /bad/.test(request.last) && broken ? fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request: no quota" }) : plain(request));
	assert.match(await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "said", text: "bad" })), /no quota/);
	assert.equal(await w.bot.answered(await w.bot.say(w.bot.main, { id: 2, kind: "said", text: "good" })), undefined);
	await w.reopen();
	const said = async () => (await w.bot.messages(w.bot.main.id, 50)).map(({ text, error }) => [text, !!error]);
	assert.deepEqual(await said(), [["bad", true], ["good", false], ["re: good", false]]);
	const [bad] = await w.bot.messages(w.bot.main.id, 50);
	assert.equal((await w.bot.messages(w.bot.main.id, 50))[0].message, 1);
	assert.match(bad.error, /额度用完了/, "the phone gets words it can act on");
	await w.bot.retry(bad.id);
	assert.equal((await said())[0][1], true, "a try that fails too");
	broken = false;
	await w.bot.retry(bad.id);
	const now = await said();
	assert.deepEqual(now[0], ["bad", false]);
	assert.equal(now.length, 4, "answered without saying it again");
	const count = w.requests.length;
	await w.bot.retry(bad.id); // nothing failed: does nothing
	assert.equal(w.requests.length, count);
});
test("the conversation tells how full it is and can be summed up; people still read everything", async (t) => {
	const w = await ready(t, (request) => request.last.startsWith("<conversation>") ? fauxAssistantMessage("<summary>six long messages</summary>") : plain(request));
	for (let i = 1; i < 7; i++) await w.bot.answered(await w.bot.say(w.bot.main, { id: i, kind: "said", text: `${i} ${"long ".repeat(1800)}` }));
	const before = await w.bot.usage();
	assert.ok(before.percent > 40 && before.percent <= 100, `${before.percent}%`);
	assert.equal(before.summary, null);
	assert.equal(await w.bot.compact(), true);
	const after = await w.bot.usage(), read = await w.bot.messages(w.bot.main.id, 50);
	assert.ok(after.percent < before.percent, `${after.percent}% after ${before.percent}%`);
	assert.ok(after.summary.length > 0 && !/<\/?summary>/.test(after.summary));
	assert.equal(read.filter(({ role }) => role === "user").length, 6);
	assert.equal(read.filter(({ role }) => role === "event").length, 1);
});
test("its size is what the provider counted, and its parts add up to it", async (t) => {
	const w = await ready(t, ({ last }) => ({ ...fauxAssistantMessage(`re: ${last}`) }));
	assert.ok((await w.bot.usage()).tokens > 500, "the rules are read from the first message on");
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "said", text: "hi\n——\n- #1 A task", words: "hi" }));
	const { entries, contributions } = await w.bot.main.context((await import("@earendil-works/chord/context")).BACKGROUND_CONTEXT), counted = contributions[entries.length - 1].at(-1).usage.totalTokens, one = await w.bot.usage();
	assert.equal(one.tokens, counted);
	assert.equal(one.percent, Math.round(counted / one.limit * 100));
	assert.ok(Math.abs(Object.values(one.parts).reduce((a, b) => a + b) - one.tokens) <= 2, JSON.stringify(one.parts));
	await w.bot.say(w.bot.main, { id: 2, kind: "note", text: "字".repeat(300) });
	const two = await w.bot.usage();
	assert.equal(two.tokens, counted + 300, "what came after it is estimated");
	assert.ok(two.parts.tasks > one.parts.tasks + 100, JSON.stringify(two.parts));
	assert.ok(two.at > 0);
});
test("the user sets when it is summed up; it counts at once", async (t) => {
	const w = await ready(t, (request) => request.last.startsWith("<conversation>") ? fauxAssistantMessage("<summary>short</summary>") : plain(request)), said = (i) => w.bot.say(w.bot.main, { id: i, kind: "said", text: `${i} ${"long ".repeat(1800)}` }).then((x) => w.bot.answered(x));
	const summed = async () => (await w.bot.usage()).summary !== null;
	assert.deepEqual([(await w.bot.usage()).auto, (await w.bot.usage()).rest], [30_000, { tokens: 20_000, minutes: 60 }]);
	w.bot.setLimits({ auto: 100_000 });
	for (let i = 1; i < 11; i++) await said(i);
	const before = await w.bot.usage();
	assert.ok(before.tokens > 42_000 && before.limit === 110_000 && !await summed(), JSON.stringify(before));
	w.bot.setLimits({ auto: 20_000, minutes: 0 });
	assert.deepEqual([(await w.bot.usage()).limit, (await w.bot.usage()).rest], [30_000, { tokens: 15_000, minutes: 0 }]);
	await said(11);
	assert.ok(await summed(), "without starting again");
	for (const bad of [{ auto: 19_999 }, { auto: 190_000 }, { auto: 30_000.5 }, { rest: 1 }, { minutes: -1 }, { minutes: "60" }]) assert.throws(() => w.bot.setLimits(bad), /范围/, JSON.stringify(bad));
	assert.equal(w.bot.limits.auto, 20_000);
	// A model with a small window: what is set for the others stays, and the rest can still be changed.
	w.bot.setLimits({ auto: 100_000, rest: 50_000 });
	for (const size of [45_000, 30_000]) {
		w.bot.size = size;
		assert.equal(w.bot.setLimits({ minutes: 30 }).auto, 100_000);
		const { auto, rest } = await w.bot.usage();
		assert.ok(auto > 0 && rest.tokens > 0 && rest.tokens <= auto, JSON.stringify({ size, auto, rest }));
	}
});
test("a new conversation leaves the old one to people, and the model starts afresh", async (t) => {
	const w = await ready(t, plain);
	assert.equal(await w.bot.startOver(), false, "nothing to leave behind");
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "said", text: "secret plan" }));
	assert.ok((await w.bot.usage()).parts.chat > 0);
	assert.equal(await w.bot.startOver(), true);
	assert.equal(await w.bot.startOver(), false, "twice is once");
	await w.reopen();
	const after = await w.bot.usage();
	assert.deepEqual([after.parts, after.summary], [{ rules: after.tokens, summary: 0, chat: 0, tasks: 0 }, null], "only what every conversation begins with");
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 2, kind: "said", text: "next" }));
	assert.doesNotMatch(w.requests.at(-1).text, /secret plan/);
	assert.match(w.requests.at(-1).text, /FILE-USER\.md/, "rules and habits are still there");
	assert.deepEqual((await w.bot.messages(w.bot.main.id, 50)).map(({ role, text }) => role === "event" ? role : text), ["secret plan", "re: secret plan", "event", "next", "re: next"]);
});
test("bot rewrites openai gpt-6 30m cache ttl to 12h when PI_CACHE_RETENTION=long", async (t) => {
	const model = { provider: "openai", api: "openai-responses", id: "gpt-6.3" };
	const base = { model: "gpt-6.3", prompt_cache_options: { mode: "implicit", ttl: "30m" } };
	assert.deepEqual(openaiCache12h(model, base, { PI_CACHE_RETENTION: "long" }), {
		payload: { model: "gpt-6.3", prompt_cache_options: { mode: "implicit", ttl: "12h" } },
	});
	assert.equal(openaiCache12h(model, base, { PI_CACHE_RETENTION: "short" }), undefined);
	assert.equal(openaiCache12h({ ...model, provider: "openai-codex" }, base, { PI_CACHE_RETENTION: "long" }), undefined);
	assert.equal(openaiCache12h({ ...model, id: "gpt-5" }, base, { PI_CACHE_RETENTION: "long" }), undefined);
	assert.equal(openaiCache12h(model, { model: "gpt-6.3", prompt_cache_options: { ttl: "12h" } }, { PI_CACHE_RETENTION: "long" }), undefined);

	// Verify GenerationTask wires beforeProviderRequest into options.onPayload during a real Bot turn.
	const prev = process.env.PI_CACHE_RETENTION;
	process.env.PI_CACHE_RETENTION = "long";
	const home = mkdtempSync(join(tmpdir(), "pi-bot-cache12h-"));
	let seenPayload;
	const faux = fauxProvider({ provider: "openai", api: "openai-responses", models: [{ id: "gpt-6.3", contextWindow: 200_000 }] });
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses([(_context, options) => {
		seenPayload = options.onPayload?.(base);
		return fauxAssistantMessage("ok");
	}]);
	const bot = await Bot.open({
		file: join(home, "c.db"), config: { model: "openai/gpt-6.3", thinking: "off" }, pi: { models, readOnlyTools: [] },
		persona: { read: () => "" }, host: { tool: async () => "ok", changed() {} },
	});
	t.after(async () => {
		if (prev === undefined) delete process.env.PI_CACHE_RETENTION;
		else process.env.PI_CACHE_RETENTION = prev;
		await bot.close();
		rmSync(home, { recursive: true, force: true });
	});
	await bot.answered(await bot.say(bot.main, { id: 1, kind: "said", text: "hi" }));
	assert.deepEqual(await seenPayload, { model: "gpt-6.3", prompt_cache_options: { mode: "implicit", ttl: "12h" } });
});
