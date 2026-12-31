// The bot's conversations on pi-durable with a scripted model: once per message, order, failure, compaction, branches.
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
		host: { tool: async (call) => { calls.push(call); return "ok"; }, memory: (id) => `MEMORY-${id}`, changed() {} },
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

test("a tool learns what the bot is at; what the service says is no message of the user", async (t) => {
	const w = await ready(t, ({ last }, message) => message.role === "toolResult" ? fauxAssistantMessage("done") : fauxAssistantMessage([fauxToolCall("task_list", {})], { stopReason: "toolUse" }));
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "wake", text: "report", taskId: 7 }));
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 2, kind: "said", text: "hi" }));
	assert.deepEqual(w.calls.map(({ spoke, tasks }) => [spoke, tasks]), [[false, [7]], [true, []]]);
	assert.notEqual(w.calls[0].key, w.calls[1].key);
	assert.deepEqual((await w.bot.messages(w.bot.main.id, 50)).map(({ text }) => text), ["done", "hi", "done"]);
	await w.bot.say(w.bot.main, { id: 3, kind: "note", text: "FYI" });
	assert.equal(w.requests.length, 4, "a note asks for no answer");
});

test("a failed answer is told and does not hold back the next message", async (t) => {
	let broken = true;
	const w = await ready(t, (request) => request.last === "bad" && broken ? fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request: no quota" }) : plain(request));
	assert.match(await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "said", text: "bad" })), /no quota/);
	assert.match((await w.bot.messages(w.bot.main.id, 50)).at(-1).error, /额度用完了/, "the phone gets words it can act on");
	broken = false;
	await w.bot.retry();
	await w.bot.main.waitForIdle({ abortSignal: undefined, value() {} });
	assert.deepEqual((await w.bot.messages(w.bot.main.id, 50)).map(({ text }) => text), ["bad", "re: bad"], "answered without saying it again");
	await w.bot.retry(); // nothing failed: does nothing
	broken = true;
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 3, kind: "said", text: "bad" }));
	assert.equal(await w.bot.answered(await w.bot.say(w.bot.main, { id: 2, kind: "said", text: "good" })), undefined);
	const now = await w.bot.messages(w.bot.main.id, 50);
	assert.equal(now.at(-1).text, "re: good");
	assert.ok(!now.some((message) => message.error));
});

test("a large task's conversation branches off, shows only its own part and compacts from the ledger", async (t) => {
	const w = await ready(t, plain);
	await w.bot.answered(await w.bot.say(w.bot.main, { id: 1, kind: "said", text: "before" }));
	const id = await w.bot.branch("ROLE"), talk = await w.bot.conversation(id);
	for (let i = 2; i < 5; i++) await w.bot.answered(await w.bot.say(talk, { id: i, kind: "user", text: `${i} ${"long ".repeat(9000)}`, taskId: 3 }));
	assert.match(w.requests[1].text, /before/);
	assert.match(w.requests[1].text, /ROLE/);
	assert.notEqual(w.requests[1].session, w.requests[0].session);
	assert.ok(!(await w.bot.messages(id, 50)).some((message) => /before/.test(message.text)));
	assert.equal((await w.bot.messages(w.bot.main.id, 50)).length, 2, "and the main one does not see it");
	const names = (await talk.agent({ abortSignal: undefined, value() {} })).tools.map((tool) => tool.name);
	assert.ok(names.includes("task_judge") && !names.includes("task_dispatch"));
	for (let i = 5; i < 9; i++) await w.bot.answered(await w.bot.say(talk, { id: i, kind: "user", text: `${i} ${"long ".repeat(9000)}`, taskId: 3 }));
	assert.match(w.requests.at(-1).text, new RegExp(`MEMORY-${id}`), "no model writes that summary");
	assert.ok(w.requests.at(-1).text.length < 260_000);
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
		persona: { read: () => "" }, host: { tool: async () => "ok", memory: () => "", changed() {} },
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
