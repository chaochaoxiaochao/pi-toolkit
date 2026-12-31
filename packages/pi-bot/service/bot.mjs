// The bot's conversations, run by pi-durable inside the service. It stores every step before it counts, continues after a
// crash, sends a message once per request ID, queues what comes while the bot is busy, and compacts by itself.
import { chmodSync, readFileSync } from "node:fs";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { AssistantEntry, CompactionTask, createRegistry, defineExtension, defineTool, GenerationTask, Harness, hook, LiveDoc, section, UserEntry } from "@earendil-works/pi-durable";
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
	 * `host` is the service: `tool(call)` does what a tool asks, `memory(conversation)` is what a compacted task conversation
	 * still has to know, `changed()` says that a phone has something new to read.
	 */
	static async open({ file, config, pi, persona, host, storage }) {
		const bot = new Bot();
		Object.assign(bot, { host, config, states: new Map(), watches: [] });
		const run = (tool) => defineTool({
			name: tool.name, description: tool.description, parameters: tool.parameters,
			// The service remembers the result under this key, so a call that a crash cut off is never done twice.
			replay: "safe",
			execute: async (args, api) => ({ output: [{ type: "text", text: await host.tool({ name: tool.name, args, key: `bot-${api.taskId}`, conversation: api.conversationId, ...await bot.origin(api.conversationId) }) }] }),
		});
		const tools = BOT_TOOLS.map(run);
		bot.mainOnly = tools.filter((_, index) => !BOT_TOOLS[index].everywhere);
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
			// The ledger already holds a task, so no model writes a summary of its conversation.
			hooks: [
				hook(CompactionTask, { beforeCompact: (_, api) => api.conversationId === bot.main.id ? undefined : { kind: "summary", summary: host.memory(api.conversationId) } }),
				hook(GenerationTask, { beforeProviderRequest: ({ model, payload }) => openaiCache12h(model, payload) }),
			],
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
			const live = docs["pi.live"], state = { busy: !!live?.run, last: entries.map(spoken).findLast(Boolean), failure: failure(live?.runFailure), waiting: docs["pi.inbox"]?.items.length ?? 0 };
			const mark = JSON.stringify(state), news = mark !== this.states.get(conversation.id)?.mark;
			if (news) this.states.set(conversation.id, { ...state, mark });
			return news;
		};
		const watch = await conversation.watch(context);
		see(watch.value);
		watch.start(async (call) => { if (call.kind === "value" && see(call.value)) this.host.changed(); });
	}
	/**
	 * Says something in a conversation, once per `id`. The user's own words stay a plain message and join what the bot is
	 * doing; anything else waits for its turn. A note asks for no answer. Resolves with the submission once it is stored.
	 */
	async say(conversation, { id, kind, text, taskId }) {
		const requestId = `message-${id}`, entry = { kind: `bot.${kind}`, data: { taskId } };
		if (kind === "note") return conversation.submit({ type: "write", requestId, entry: { ...entry, model: [{ role: "user", content: text, timestamp: Date.now() }] } }, context);
		return conversation.submit({ type: "input", requestId, content: text, ...(kind === "said" ? {} : { entry }), whenBusy: kind === "wake" ? "followUp" : "steer" }, context);
	}
	/** Resolves when the bot is through with it: undefined, or why there was no answer. */
	async answered(submission) {
		const end = await submission.wait(context);
		return end.status === "unanswered" && !["aborted", "reset"].includes(end.reason) ? failure(end) : undefined;
	}
	/** Answers what a failed run left unanswered, without the user saying it again. */
	async retry() {
		if (!this.state().failure || this.state().busy) return;
		await this.main.submit({ type: "continue" }, context);
	}
	async withdraw(id) { await (await this.harness.submission(id, context))?.abort(context); }
	async abort(id) { await (await this.conversation(id))?.abort(context); }

	/** What started the run a tool call belongs to: did the user speak in it, and which tasks was the bot woken for? */
	async origin(id) {
		const run = (await this.harness.snapshot(LiveDoc, id, context))?.run;
		if (!run?.first) return { spoke: false, tasks: [] };
		const { items } = await (await this.conversation(id)).entries({ minEntryId: run.first }, 500, undefined, context);
		return { spoke: items.some((entry) => UserEntry.is(entry) || entry.kind === "bot.user"), tasks: items.filter((entry) => entry.kind === "bot.wake").map((entry) => entry.data.taskId).filter(Boolean) };
	}
	/** A conversation for one large task. It starts with what the main one knows, up to its last complete answer. */
	async branch(instructions) {
		const agent = { ...this.agent, instructions, tools: { remove: this.mainOnly } }, ownership = { kind: "ownerless" };
		await Promise.race([this.main.waitForIdle(context), new Promise((resolve) => setTimeout(resolve, 5000))]);
		const { items } = await this.main.entries({}, 200, undefined, context);
		const at = items.find((entry) => AssistantEntry.is(entry) && entry.model[0].stopReason === "stop");
		const made = at ? await this.main.fork(at.id, { ownership, agent }, context) : await this.harness.createConversation({ ownership, agent }, context);
		return made.id;
	}
	/** The latest messages people read, oldest first. A task's conversation shows only what came after it branched off. */
	async messages(id, limit) {
		const conversation = await this.conversation(id), found = [];
		await this.follow(conversation);
		for (let cursor; found.length < limit;) {
			const page = await conversation.entries({}, 200, cursor, context);
			for (const entry of page.items) { const said = entry.conversationId === id && spoken(entry); if (said) found.push(said); }
			cursor = page.next;
			if (!cursor) break;
		}
		const messages = found.slice(0, limit).reverse(), { failure: error, busy } = this.state(id);
		if (error && !busy) messages.push({ id: `error-${messages.at(-1)?.id}`, role: "assistant", text: "", error: modelTrouble(error), at: (messages.at(-1)?.at ?? Date.now()) + 1 });
		return messages;
	}
}

function spoken(entry) {
	const user = UserEntry.is(entry);
	if (!user && !AssistantEntry.is(entry)) return;
	const [message] = entry.model;
	// An answer that was cut off or failed is followed by another try.
	if (!user && ["aborted", "error"].includes(message.stopReason)) return;
	const text = wrote(message);
	return text ? { id: entry.id, role: user ? "user" : "assistant", text, at: message.timestamp } : undefined;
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
