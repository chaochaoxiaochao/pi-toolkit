// The bot's conversation, run by pi-durable inside the service. It stores every step before it counts, continues after a
// crash, sends a message once per request ID, queues what comes while the bot is busy, and compacts by itself.
import { chmodSync, readFileSync } from "node:fs";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { AssistantEntry, CompactionEntry, createRegistry, defineExtension, defineTool, GenerationTask, Harness, hook, LiveDoc, section } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { modelTrouble } from "./texts.mjs";
import { BOT_TOOLS } from "./tools.mjs";

/**
 * When the conversation is summed up; the user can change it. What matters is in the ledger, and a small context is cheap to
 * read again: at `auto` tokens, long before the model's limit, or from `rest` tokens on once nobody spoke for `minutes` (0: never).
 */
export const LIMITS = { auto: 30_000, rest: 20_000, minutes: 60 };
/** The least that leaves something to sum up besides the rules and the latest words, which stay as they are. */
const LEAST = { auto: 20_000, rest: 15_000 };
/** It begins this much earlier than it has to, in the background, so that nobody waits for it. */
const BACKGROUND_TOKENS = 10_000;
/** Room for the answer. */
const RESERVE_TOKENS = 16_384;
/** A rough count: a Chinese character is about a token, of other text four characters are. */
const tokensOf = (text) => { const wide = (text.match(/[\u2e80-\uffef]/g) ?? []).length; return wide + (text.length - wide) / 4; };
const RULES = readFileSync(new URL("../prompts/bot.md", import.meta.url), "utf8");
const wrote = (message) => (typeof message.content === "string" ? message.content : message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")).trim();
const reference = (name) => ({ provider: name.slice(0, name.indexOf("/")), modelId: name.slice(name.indexOf("/") + 1) });

export class Bot {
	/**
	 * `host` is the service: `tool(call)` does what a tool asks, `changed()` says that a phone has something new to read.
	 */
	static async open({ file, config, pi, persona, host, storage, limits = {} }) {
		const bot = new Bot();
		Object.assign(bot, { host, config, persona, models: pi.models, toolText: JSON.stringify([...BOT_TOOLS, ...pi.readOnlyTools].map(({ name, description, parameters }) => ({ name, description, parameters }))), states: new Map(), saying: new Map() });
		const run = (tool) => defineTool({
			name: tool.name, description: tool.description, parameters: tool.parameters,
			// The service remembers the result under this key, so a call that a crash cut off is never done twice.
			replay: "safe",
			execute: async (args, api) => ({ output: [{ type: "text", text: await host.tool({ name: tool.name, args, key: `bot-${api.taskId}`, conversation: api.conversationId, ...await bot.origin(api.conversationId) }) }] }),
		});
		const tools = BOT_TOOLS.map(run);
		const look = pi.readOnlyTools.map((tool) => defineTool({
			name: tool.name, description: tool.description, parameters: JSON.parse(JSON.stringify(tool.parameters)), replay: "safe",
			execute: async (args, api, { abortSignal }) => ({ output: (await tool.execute(api.callId, args, abortSignal)).content }),
		}));
		const registry = createRegistry();
		registry.install(defineExtension({
			name: "pi-bot", tools: [...tools, ...look],
			sections: [
				section("rules", () => RULES, { tag: false }), section("soul", () => persona.read("SOUL.md")), section("user", () => persona.read("USER.md")), section("extra", () => persona.read("AGENTS.md")),
				section("today", () => new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" })),
			],
			hooks: [hook(GenerationTask, { beforeProviderRequest: ({ model, payload }) => openaiCache12h(model, payload) })],
		}));
		const model = reference(config.model), size = pi.models.getModel(model.provider, model.modelId)?.contextWindow ?? 0;
		bot.size = size;
		bot.limits = { ...LIMITS, ...limits };
		bot.harness = await Harness.open(storage ?? await openNodeSqliteStorage(file), {
			models: pi.models, registry,
			// Read at each use, so a change counts at once.
			settings: () => ({
				// One failed answer must not hold back what waits behind it.
				afterFailedRun: "continue",
				compaction: { keepRecentTokens: 8000, backgroundTokens: BACKGROUND_TOKENS, reserveTokens: bot.size ? bot.size - bot.auto - BACKGROUND_TOKENS : RESERVE_TOKENS },
				// Nobody watches an answer grow, so it is stored less often.
				progress: { partialIntervalMs: 2000 },
			}),
			onReport: (report) => console.error(`bot 对话 ${report.kind}：${report.error?.stack ?? report.error}`),
		}, context);
		if (file) chmodSync(file, 0o600);
		bot.agent = { model, thinkingLevel: config.thinking };
		bot.main = await bot.harness.root(context, { agent: bot.agent });
		await bot.main.configure(bot.agent, context);
		await bot.follow(bot.main);
		bot.harness.resume();
		return bot;
	}
	/** The most `auto` can be with this model. */
	get most() { return this.size ? Math.max(1, this.size - RESERVE_TOKENS - BACKGROUND_TOKENS) : 200_000; }
	get auto() { return Math.min(this.limits.auto, this.most); }
	/** Below `auto`, or it would never come to it. */
	get rest() { return { tokens: Math.min(this.limits.rest, Math.max(this.auto - 5000, Math.ceil(this.auto / 2))), minutes: this.limits.minutes }; }
	/** Checks and takes new limits. Returns all of them. */
	setLimits({ auto, rest, minutes }) {
		// What was not touched stays, also when it is more than this model can: another one may follow.
		const whole = (value, from, to) => value === undefined || Number.isInteger(value) && value >= from && value <= to;
		if (!whole(auto, LEAST.auto, Math.max(LEAST.auto, this.most)) || !whole(rest, LEAST.rest, 1_000_000) || !whole(minutes, 0, 24 * 60)) throw new RangeError("这个数不在能选的范围里");
		return this.limits = { auto: auto ?? this.limits.auto, rest: rest ?? this.limits.rest, minutes: minutes ?? this.limits.minutes };
	}
	/** Another model from the next answer on. The conversation stays; the new model reads it again. */
	async setModel({ model: name, thinking }) {
		const model = reference(name);
		this.agent = { model, thinkingLevel: thinking };
		this.size = this.models.getModel(model.provider, model.modelId)?.contextWindow ?? 0;
		await this.main.configure(this.agent, context);
	}
	/** Settles when the storage failed; the service has to start again then. */
	get failed() { return this.harness.closed.then((end) => end.kind === "failed" ? end.error : new Promise(() => {})); }
	async close() { await this.harness.close(context); }

	conversation(id) { return id === this.main.id ? this.main : this.harness.conversation(id, context); }
	/** Whether the bot is at work in a conversation, and what was said last. */
	state(id = this.main.id) { return this.states.get(id) ?? { busy: false }; }
	/** Tells the service when somebody said something, or the bot started or stopped. */
	async follow(conversation) {
		if (this.states.has(conversation.id)) return;
		const see = ({ entries, docs }) => {
			const live = docs["pi.live"], state = { busy: !!live?.run, last: entries.map(spoken).findLast(Boolean), size: entries.at(-1)?.id, waiting: docs["pi.inbox"]?.items.length ?? 0 };
			const mark = JSON.stringify(state), news = mark !== this.states.get(conversation.id)?.mark;
			if (news) this.states.set(conversation.id, { ...state, mark });
			return news;
		};
		const watch = await conversation.watch(context);
		see(watch.value);
		watch.start(async (call) => { if (call.kind === "value" && see(call.value)) this.host.changed(); });
	}
	/**
	 * Says something, once per `id`. `words` is what the user sees when the text for the model says more. A note and an
	 * answer the user typed to a card need no reply. Everything else gets a run of its own: what the bot does is then
	 * always about one message. Resolves with the submission once it is stored.
	 */
	async say(conversation, { id, kind, text, words, taskId, message = kind === "said" || kind === "answered" ? id : undefined, quiet = false }) {
		const entry = { kind: `bot.${kind}`, data: { id, ...(taskId ? { taskId } : {}), ...(message ? { message } : {}), ...(kind === "wake" ? { quiet } : {}), ...(words ?? (kind === "said" && text) ? { words: words ?? text } : {}) } };
		const submission = await conversation.submit(kind === "note" || kind === "answered"
			? { type: "write", requestId: `message-${id}`, entry: { ...entry, model: [{ role: "user", content: text, timestamp: Date.now() }] } }
			: { type: "input", requestId: `message-${id}`, content: text, entry, whenBusy: "followUp" }, context);
		if (kind === "said") this.saying.set(submission.id, id);
		return submission;
	}
	/** Resolves when the bot is through with it: undefined, or why there was no answer. The user's words keep the error. */
	async answered(submission) {
		const end = await submission.wait(context), error = end.status === "unanswered" && !["aborted", "reset"].includes(end.reason) ? failure(end) : undefined;
		const id = this.saying.get(submission.id);
		this.saying.delete(submission.id);
		if (id) await this.mark(id, error);
		return error;
	}
	/** Shown only, the model never sees it. The latest mark of a message counts. */
	async mark(id, error = null) {
		const { items } = await this.main.entries({}, 200, undefined, context), last = items.find((entry) => entry.kind === "bot.mark" && entry.data.message === id);
		if ((last?.data.error ?? null) !== error) await this.main.submit({ type: "write", entry: { kind: "bot.mark", data: { message: id, error } } }, context);
	}
	/** Answers the user's words that got no answer, however much was said since. `messageId` is the one `messages()` gave. */
	async retry(messageId) {
		const failed = (await this.messages(this.main.id, 200)).find((message) => message.id === messageId && message.error);
		if (!failed || [...this.saying.values()].includes(failed.message)) return;
		const text = `这句刚才没处理成，现在处理：${failed.text}`;
		const submission = await this.main.submit({ type: "input", content: text, entry: { kind: "bot.retry", data: { message: failed.message, words: failed.text } }, whenBusy: "followUp" }, context);
		// The mark goes when there is an answer, not before: a crash in between leaves the words visible.
		this.saying.set(submission.id, failed.message);
		return this.answered(submission);
	}
	async withdraw(id) { await (await this.harness.submission(id, context))?.abort(context); }
	/** Ends the answer the bot is at. Agents go on. */
	async abort(id = this.main.id) { await (await this.conversation(id))?.abort(context); }

	/** What a tool call is about: the user's words and their message, and the tasks the bot was woken for. */
	async origin(id) {
		const run = (await this.harness.snapshot(LiveDoc, id, context))?.run;
		if (!run?.first) return { spoke: false, tasks: [] };
		const { items } = await (await this.conversation(id)).entries({ minEntryId: run.first }, 500, undefined, context);
		const own = items.filter((entry) => ["bot.said", "bot.retry", "bot.wake"].includes(entry.kind)), spoken = own.find((entry) => entry.kind !== "bot.wake") ?? own.find((entry) => entry.data.message);
		return { spoke: !!spoken && spoken.kind !== "bot.wake", said: spoken?.data.words, message: spoken?.data.message, tasks: own.filter((entry) => entry.kind === "bot.wake").map((entry) => entry.data.taskId).filter(Boolean) };
	}
	/** The latest messages people read, oldest first. */
	async messages(id, limit) {
		const conversation = await this.conversation(id), found = [], marks = new Map();
		let hidden = [];
		await this.follow(conversation);
		// Newest first. What the bot says to a report is not for the user, who gets a card: an answer waits here until its cause is known.
		for (let cursor; found.length < limit;) {
			const page = await conversation.entries({}, 200, cursor, context);
			for (const entry of page.items) {
				if (entry.kind === "bot.mark") { if (!marks.has(entry.data.message)) marks.set(entry.data.message, entry.data.error); continue; }
				if (CompactionEntry.is(entry)) { hidden.push({ id: entry.id, role: "event", text: "整理了前面的对话，记录都在上面", at: entry.model?.[0]?.timestamp ?? 0 }); continue; }
				if (entry.kind === "bot.fresh") { hidden.push({ id: entry.id, role: "event", text: "开了新会话，前面的聊天 Bot 不再带着", at: entry.data.at }); continue; }
				const answer = spoken(entry);
				if (answer) { hidden.push(answer); continue; }
				if (!["bot.said", "bot.wake", "bot.answered", "bot.retry"].includes(entry.kind)) continue;
				if (entry.kind === "bot.retry" && !marks.has(entry.data.message) && hidden.some((item) => item.role === "assistant")) marks.set(entry.data.message, null);
				found.push(...hidden.filter((item) => item.role === "event" || !entry.data.quiet));
				hidden = [];
				if (entry.kind === "bot.said" || entry.kind === "bot.answered") {
					const error = marks.get(entry.data.message);
					found.push({ id: entry.id, role: "user", text: entry.data.words, at: entry.model[0].timestamp, message: entry.data.message, ...(error ? { error: modelTrouble(error) } : {}) });
				}
			}
			cursor = page.next;
			if (!cursor) break;
		}
		const messages = found.slice(0, limit).reverse();
		// An event without its own time stands where it happened.
		messages.forEach((message, index) => { message.at ||= messages[index - 1]?.at ?? messages[index + 1]?.at ?? Date.now(); });
		return messages;
	}
	/**
	 * How much the model reads with the next message: what the provider counted last, and an estimate of what came after.
	 * `parts` tells what it is made of. Nobody counts those one by one, so they are estimates that add up to the whole.
	 */
	async usage() {
		const view = await this.main.context(context), { head } = view, after = head?.id ?? -Infinity, parts = { rules: this.fixed(), summary: 0, chat: 0, tasks: 0 };
		let measured, later = 0;
		view.entries.forEach((entry, index) => {
			const messages = (view.contributions[index] ?? []).filter((message) => message.role !== "system");
			let size = 0;
			for (const message of messages) {
				const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
				const text = tokensOf(content.map((part) => part.text ?? "").join("\n")), calls = tokensOf(content.filter((part) => part.type === "toolCall").map((part) => part.name + JSON.stringify(part.arguments)).join("\n"));
				// The tasks stand below the user's words in every message.
				const words = ["bot.said", "bot.answered", "bot.retry"].includes(entry.kind) ? Math.min(text, tokensOf(entry.data.words ?? "")) : message.role === "assistant" ? text : 0;
				if (CompactionEntry.is(entry)) parts.summary += text; else { parts.chat += words; parts.tasks += text - words + calls; }
				size += text + calls;
			}
			const used = entry.id > after && messages.findLast((message) => message.role === "assistant" && message.usage?.totalTokens > 0);
			if (used) { measured = used.usage.totalTokens; later = 0; } else later += size;
		});
		const sum = parts.rules + parts.summary + parts.chat + parts.tasks, tokens = Math.round(measured === undefined ? sum : measured + later);
		for (const name in parts) parts[name] = Math.round(parts[name] * tokens / sum);
		const summary = head && CompactionEntry.is(head) ? wrote(head.model[0]).replace(/^The conversation history before[^\n]*\n/, "").replace(/<\/?[a-z_-]+>/gi, "").trim() : null;
		const limit = this.auto + BACKGROUND_TOKENS;
		return { percent: Math.min(100, Math.round(tokens / limit * 100)), tokens, limit, auto: this.auto, most: this.most, rest: this.rest, parts, summary, at: view.messages.at(-1)?.timestamp ?? null };
	}
	/** What every request begins with: the rules, the user's files and the tools. */
	fixed() { return tokensOf(RULES + ["SOUL.md", "USER.md", "AGENTS.md"].map((name) => this.persona.read(name)).join("\n") + this.toolText); }
	/** The model starts afresh. What people read, the tasks and what was remembered stay. False when there is nothing to leave behind. */
	async startOver() {
		if (!(await this.main.context(context)).messages.some((message) => message.role !== "system")) return false;
		await (await this.main.submit({ type: "write", entry: { kind: "bot.fresh", head: "self", data: { at: Date.now() } } }, context)).wait(context);
		return true;
	}
	/** Sums up the older part now. False when there is too little to sum up. */
	async compact() {
		const end = await this.harness.waitForTask(await this.main.compact(undefined, context), context), { outcome } = end.state;
		if (outcome.status !== "completed") throw new Error(modelTrouble(outcome.error?.message ?? outcome.status));
		return !!(outcome.result.entryId ?? outcome.result.submissionId);
	}
}

/** What the bot said, or undefined for anything else. */
function spoken(entry) {
	if (!AssistantEntry.is(entry)) return;
	const [message] = entry.model;
	// An answer that was cut off or failed is followed by another try.
	if (["aborted", "error"].includes(message.stopReason)) return;
	const text = wrote(message);
	return text ? { id: entry.id, role: "assistant", text, at: message.timestamp } : undefined;
}
function failure(end) {
	if (!end || ["aborted", "reset"].includes(end.reason)) return;
	const detail = typeof end.detail === "string" ? end.detail : "";
	return end.reason === "no_model" ? `找不到模型 ${detail}` : detail || end.reason;
}
/** Matches pi-toolkit's openai-cache-12h extension: pi-durable calls ModelRuntime directly and skips Pi extension hooks. */
export function openaiCache12h(model, payload, env = process.env) {
	if (env.PI_CACHE_RETENTION !== "long" || !payload || typeof payload !== "object" || Array.isArray(payload)) return;
	if (model?.provider !== "openai" || model?.api !== "openai-responses") return;
	if (model.id !== "gpt-6" && !model.id.startsWith("gpt-6-") && !model.id.startsWith("gpt-6.")) return;
	const options = payload.prompt_cache_options;
	if (!options || typeof options !== "object" || Array.isArray(options) || options.ttl !== "30m") return;
	return { payload: { ...payload, prompt_cache_options: { ...options, ttl: "12h" } } };
}
