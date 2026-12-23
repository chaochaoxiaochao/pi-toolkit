import assert from "node:assert/strict";
import {
	bindSessionJobRuntime,
	CACHE_REFRESH_ENTRY_TYPE,
	cacheRefreshFromPi,
	SESSION_JOB_BROKER_SYMBOL,
} from "../src/session-jobs/index.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-01-01T00:00:00Z");

class FakeClock {
	nowMs = T0;
	timers = [];
	now() { return this.nowMs; }
	setTimeout(callback, delayMs) {
		const timer = { at: this.nowMs + delayMs, callback };
		this.timers.push(timer);
		return timer;
	}
	clearTimeout(timer) { this.timers = this.timers.filter((item) => item !== timer); }
	async advanceTo(minutes) {
		const target = T0 + minutes * MINUTE;
		for (;;) {
			this.timers.sort((a, b) => a.at - b.at);
			const next = this.timers[0];
			if (!next || next.at > target) break;
			this.timers.shift();
			this.nowMs = next.at;
			next.callback();
			await flush();
		}
		this.nowMs = target;
	}
}

async function flush() {
	for (let index = 0; index < 10; index++) await new Promise((resolve) => setImmediate(resolve));
}

const fakePi = {
	convertToLlm: (messages) => messages.filter((message) => message.role !== "custom"),
	getPromptCacheTtlMs: (model) => model.ttlMs,
	getCacheWarmingDelayMs: (ttlMs) => ttlMs * 0.9,
	getCacheWarmingRequestOptions: (options, signal) => ({ ...options, maxTokens: 1, disableContinuation: true, maxRetries: 0, signal }),
	isCacheWarmingReplayable: (model) => model.replayable !== false,
	evaluateCacheWarming: (model, promptTokens) => ({ warmCost: promptTokens * (model.warmRate ?? 0.1), missCost: promptTokens * 1.25, economicsAvailable: promptTokens > 0 }),
	idleWarmingLimitMs: 30 * MINUTE,
};

const cage = { provider: "claude-cage", id: "opus", api: "cage", ttlMs: 60 * MINUTE };
const codex = { provider: "openai-codex", id: "gpt", api: "responses", ttlMs: 30 * MINUTE };
const hit = { input: 240, output: 1, cacheRead: 7680, cacheWrite: 0 };

class Harness {
	handlers = new Map();
	messages = [];
	entries = [];
	custom = [];
	sent = [];
	calls = [];
	idle = true;
	usage = hit;
	clock = new FakeClock();
	jobs = [];

	constructor(model, { pi = fakePi } = {}) {
		delete globalThis[SESSION_JOB_BROKER_SYMBOL];
		this.model = model;
		const harness = this;
		this.context = {
			cwd: "/tmp",
			isIdle: () => harness.idle,
			get model() { return harness.model; },
			thinkingLevel: "high",
			sessionManager: { getSessionId: () => "session", getEntries: () => harness.entries },
			modelRegistry: {
				streamSimple: (model, context, options) => {
					harness.calls.push({ model, context, options });
					return { result: async () => {
						const built = model.api === "cage"
							? { context: { messages: context.messages }, options: { maxTokens: options.maxTokens, cacheRetention: "long" } }
							: { model: model.id, input: context.messages, max_output_tokens: Math.max(16, options.maxTokens) };
						const replaced = await options.onPayload?.(built, model);
						harness.sent.push(replaced === undefined ? built : replaced);
						return { role: "assistant", stopReason: "length", provider: model.provider, model: model.id, usage: harness.usage };
					} };
				},
			},
			ui: { notify() {} },
		};
		const api = {
			on: (event, handler) => {
				const handlers = this.handlers.get(event) ?? [];
				handlers.push(handler);
				this.handlers.set(event, handlers);
			},
			sendMessage: (message, options) => this.messages.push({ message, options }),
			appendEntry: (customType, data) => this.custom.push({ customType, data }),
		};
		this.binding = bindSessionJobRuntime(api, { clock: this.clock, cacheRefresh: pi });
	}

	async emit(event, payload = {}) {
		const results = [];
		for (const handler of this.handlers.get(event) ?? []) results.push(await handler(payload, this.context));
		return results;
	}

	async start() { await this.emit("session_start"); }

	/** One parent turn: Pi builds the context, sends the payload, and the assistant reply lands. */
	async turn(payload, messages = [{ role: "user", content: "hello" }]) {
		this.idle = false;
		await this.emit("agent_start");
		const results = await this.emit("context_with_system", { messages });
		assert.ok(results.every((result) => result === undefined), "context handler must not replace messages");
		const replaced = await this.emit("before_provider_request", { payload });
		assert.ok(replaced.every((result) => result === undefined), "provider handler must not replace the payload");
		this.entries.push({ type: "message", timestamp: new Date(this.clock.now()).toISOString(), message: { role: "assistant", usage: { input: 7902, output: 10, cacheRead: 0, cacheWrite: 0 } } });
		this.idle = true;
		await this.emit("agent_settled", { aborted: false });
	}

	backgroundJob({ foreground = false } = {}) {
		let finish;
		const done = new Promise((resolve) => { finish = resolve; });
		const handle = this.binding.requireRuntime().start({
			kind: "test", label: "job", foreground,
			run: () => done,
			completion: () => undefined,
		});
		return { handle, finish: async () => { finish({ status: "succeeded", result: 1 }); await flush(); } };
	}
}

const cagePayload = (messages) => ({ context: { messages }, options: { reasoning: "high", maxTokens: 64_000, cacheRetention: "long", timeoutMs: 600_000 } });
const codexPayload = (messages) => ({ model: "gpt", input: messages, max_output_tokens: 128_000, store: false, prompt_cache_key: "session", extension_field: "kept" });

// Cage-like envelope: refresh at Pi's due time with the parent's payload and only the output cap changed.
{
	const harness = new Harness(cage);
	await harness.start();
	const messages = [{ role: "user", content: "hello" }, { role: "custom", content: "note" }];
	const payload = cagePayload(messages);
	const job = harness.backgroundJob();
	await flush();
	await harness.turn(payload, messages);
	await harness.clock.advanceTo(53);
	assert.equal(harness.calls.length, 0, "no refresh before the warming delay");
	await harness.clock.advanceTo(54);
	assert.equal(harness.calls.length, 1);
	assert.deepEqual(harness.calls[0].context.messages, [{ role: "user", content: "hello" }], "messages go through convertToLlm");
	assert.equal(harness.calls[0].options.disableContinuation, true);
	assert.equal(harness.calls[0].options.sessionId, "session");
	assert.equal(harness.calls[0].options.reasoning, "high");
	assert.deepEqual(harness.sent[0], { ...payload, options: { ...payload.options, maxTokens: 1 } });
	assert.equal(payload.options.maxTokens, 64_000, "captured payload is not mutated");
	assert.deepEqual(harness.custom, [{ customType: CACHE_REFRESH_ENTRY_TYPE, data: { provider: "claude-cage", model: "opus", usage: hit } }]);
	assert.equal(harness.messages.length, 0, "refresh adds nothing to the conversation");
	await harness.clock.advanceTo(108);
	assert.equal(harness.calls.length, 2, "refresh repeats from the last refresh");
	await job.finish();
	await harness.clock.advanceTo(300);
	assert.equal(harness.calls.length, 2);
}

// Codex: Pi's own idle warm goes first; our refresh restarts from Pi's cache_warm entry.
{
	const harness = new Harness(codex);
	await harness.start();
	const payload = codexPayload([{ role: "user", content: "hello" }]);
	harness.backgroundJob();
	await flush();
	await harness.turn(payload);
	await harness.clock.advanceTo(27);
	harness.entries.push({ type: "usage", kind: "cache_warm", timestamp: new Date(harness.clock.now()).toISOString() });
	await harness.clock.advanceTo(53);
	assert.equal(harness.calls.length, 0, "Pi's warm at minute 27 covers the first refresh");
	await harness.clock.advanceTo(54);
	assert.equal(harness.calls.length, 1);
	assert.deepEqual(harness.sent[0], { ...payload, max_output_tokens: 16 });
	await harness.clock.advanceTo(81);
	assert.equal(harness.calls.length, 2);
}

// Codex without Pi's warm: the grace delay still refreshes before the cache expires.
{
	const harness = new Harness(codex);
	await harness.start();
	harness.backgroundJob();
	await flush();
	await harness.turn(codexPayload([]));
	await harness.clock.advanceTo(27.5);
	assert.equal(harness.calls.length, 0);
	await harness.clock.advanceTo(28);
	assert.equal(harness.calls.length, 1);
}

// No background job, or only a foreground job: Pi's own warming is left alone.
for (const foreground of [undefined, true]) {
	const harness = new Harness(cage);
	await harness.start();
	if (foreground) harness.backgroundJob({ foreground: true });
	await flush();
	await harness.turn(cagePayload([]));
	await harness.clock.advanceTo(200);
	assert.equal(harness.calls.length, 0);
}

// A job started after the parent settled starts refreshing.
{
	const harness = new Harness(cage);
	await harness.start();
	await harness.turn(cagePayload([]));
	harness.backgroundJob();
	await flush();
	await harness.clock.advanceTo(54);
	assert.equal(harness.calls.length, 1);
}

// A new agent run cancels the scheduled refresh.
{
	const harness = new Harness(cage);
	await harness.start();
	harness.backgroundJob();
	await flush();
	await harness.turn(cagePayload([]));
	harness.idle = false;
	await harness.emit("agent_start");
	await harness.clock.advanceTo(200);
	assert.equal(harness.calls.length, 0);
}

// A parent that is busy without an agent run, such as during manual compaction, is not refreshed.
{
	const harness = new Harness(cage);
	await harness.start();
	harness.backgroundJob();
	await flush();
	await harness.turn(cagePayload([]));
	harness.idle = false;
	await harness.clock.advanceTo(200);
	assert.equal(harness.calls.length, 0);
}

// A request without a session context, such as compaction, does not replace the captured request.
{
	const harness = new Harness(cage);
	await harness.start();
	harness.backgroundJob();
	await flush();
	const payload = cagePayload([{ role: "user", content: "main" }]);
	await harness.turn(payload, [{ role: "user", content: "main" }]);
	await harness.emit("before_provider_request", { payload: { context: { messages: ["summary"] }, options: { maxTokens: 9 } } });
	await harness.clock.advanceTo(54);
	assert.deepEqual(harness.sent[0].context, payload.context);
}

// A refresh that misses the cache stops refreshing.
{
	const harness = new Harness(cage);
	await harness.start();
	harness.backgroundJob();
	await flush();
	harness.usage = { input: 7902, output: 1, cacheRead: 0, cacheWrite: 0 };
	await harness.turn(cagePayload([]));
	await harness.clock.advanceTo(200);
	assert.equal(harness.calls.length, 1);
	assert.equal(harness.custom.length, 1, "the miss is still recorded");
}

// Refreshing stops once its cost would exceed one cache miss.
{
	const harness = new Harness({ ...cage, warmRate: 0.5 });
	await harness.start();
	harness.backgroundJob();
	await flush();
	await harness.turn(cagePayload([]));
	await harness.clock.advanceTo(500);
	assert.equal(harness.calls.length, 2, "0.5 + 0.5 fits 1.25, a third does not");
}

// A request that cannot be replayed safely, or a model without a cache lifetime, is never refreshed.
for (const model of [{ ...cage, replayable: false }, { ...cage, ttlMs: undefined }]) {
	const harness = new Harness(model);
	await harness.start();
	harness.backgroundJob();
	await flush();
	await harness.turn(cagePayload([]));
	await harness.clock.advanceTo(200);
	assert.equal(harness.calls.length, 0);
}

// A built payload whose output cap the captured payload lacks is sent as built.
{
	const harness = new Harness(codex);
	await harness.start();
	harness.backgroundJob();
	await flush();
	await harness.turn({ model: "gpt", input: [] });
	await harness.clock.advanceTo(28);
	assert.deepEqual(harness.sent[0], { model: "gpt", input: [{ role: "user", content: "hello" }], max_output_tokens: 16 });
}

// A clock tick between sentAt and touchedAt during onProviderRequest must not disable Pi's idle warming yield window.
{
	const harness = new Harness(codex);
	const originalNow = harness.clock.now.bind(harness.clock);
	let advanceOnRead = false;
	harness.clock.now = () => {
		const value = originalNow();
		if (advanceOnRead) harness.clock.nowMs += 1;
		return value;
	};
	await harness.start();
	harness.backgroundJob();
	await flush();
	harness.idle = false;
	await harness.emit("agent_start");
	await harness.emit("context_with_system", { messages: [{ role: "user", content: "hello" }] });
	advanceOnRead = true;
	await harness.emit("before_provider_request", { payload: codexPayload([{ role: "user", content: "hello" }]) });
	advanceOnRead = false;
	harness.entries.push({ type: "message", timestamp: new Date(harness.clock.now()).toISOString(), message: { role: "assistant", usage: { input: 7902, output: 10, cacheRead: 0, cacheWrite: 0 } } });
	harness.idle = true;
	await harness.emit("agent_settled", { aborted: false });
	// codex TTL = 30m, delay = 27m; with piWarmsFirst yield (+0.75m = 27.75m), 27.5m must still wait for Pi.
	await harness.clock.advanceTo(27.5);
	assert.equal(harness.calls.length, 0, "single timestamp capture preserves Pi's idle warming yield window");
	await harness.clock.advanceTo(28);
	assert.equal(harness.calls.length, 1);
}

// The Pi adapter requires every cache warming export.
{
	const ai = Object.fromEntries(["getPromptCacheTtlMs", "getCacheWarmingDelayMs", "getCacheWarmingRequestOptions", "isCacheWarmingReplayable", "evaluateCacheWarming"].map((name) => [name, () => {}]));
	assert.ok(cacheRefreshFromPi({ ...ai, CACHE_WARMING_MAX_IDLE_AGE_MS: 1 }, { convertToLlm() {} }));
	assert.equal(cacheRefreshFromPi(ai, { convertToLlm() {} }), undefined);
	assert.equal(cacheRefreshFromPi({ ...ai, CACHE_WARMING_MAX_IDLE_AGE_MS: 1 }, {}), undefined);
}

console.log("PASS cache refresh");
