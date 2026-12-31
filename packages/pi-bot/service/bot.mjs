// The bot's conversation, run by pi-durable inside the service. It stores every step before it counts, continues after a
// crash, sends a message once per request ID, queues what comes while the bot is busy, and compacts by itself.
import { chmodSync, readFileSync } from "node:fs";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { AssistantEntry, CompactionEntry, createRegistry, defineExtension, defineTool, GenerationTask, Harness, hook, LiveDoc, section } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { modelTrouble } from "./texts.mjs";
import { BOT_TOOLS } from "./tools.mjs";

/** What matters is in the ledger, and a small context is cheap to read again: compact long before the model's limit. */
const COMPACT_TOKENS = 40_000;
const RULES = readFileSync(new URL("../prompts/bot.md", import.meta.url), "utf8");
const wrote = (message) => (typeof message.content === "string" ? message.content : message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")).trim();
const reference = (name) => ({ provider: name.slice(0, name.indexOf("/")), modelId: name.slice(name.indexOf("/") + 1) });

export class Bot {
	/**
	 * `host` is the service: `tool(call)` does what a tool asks, `changed()` says that a phone has something new to read.
	 */
	static async open({ file, config, pi, persona, host, storage }) {
		const bot = new Bot();
		Object.assign(bot, { host, config, states: new Map(), saying: new Map() });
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
		bot.harness = await Harness.open(storage ?? await openNodeSqliteStorage(file), {
			models: pi.models, registry,
			settings: {
				// One failed answer must not hold back what waits behind it.
				afterFailedRun: "continue",
				compaction: { keepRecentTokens: 8000, backgroundTokens: 10_000, ...(size > 2 * COMPACT_TOKENS ? { reserveTokens: size - COMPACT_TOKENS } : {}) },
				// Nobody watches an answer grow, so it is stored less often.
				progress: { partialIntervalMs: 2000 },
			},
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
	/** How full the conversation is, in percent of where it gets summed up by itself, and the last summary. */
	async usage() {
		const { messages, head } = await this.main.context(context), text = JSON.stringify(messages), wide = (text.match(/[\u2e80-\uffef]/g) ?? []).length;
		const summary = head && CompactionEntry.is(head) ? wrote(head.model[0]).replace(/^The conversation history before[^\n]*\n/, "").replace(/<\/?[a-z_-]+>/gi, "").trim() : null;
		return { percent: Math.min(100, Math.round((RULES.length + wide + (text.length - wide) / 4) / COMPACT_TOKENS * 100)), summary };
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
