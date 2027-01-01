import { type ExtensionAPI, type ExtensionContext, SettingsManager } from "@earendil-works/pi-coding-agent";
import { type Delivery, ServiceLink } from "./link.ts";

export const MESSAGE_TYPE = "pi-bot";
/** The user chose another model on the phone. It counts from there on, also before it said anything. */
const MODEL_ENTRY = "pi-bot-model";
const ACTIVITY_MS = 5000;
/** How long a provider may take to list its models. */
const MODEL_WAIT_MS = 20_000;

export interface BotSession {
	link(): ServiceLink;
	context(): ExtensionContext | undefined;
	lastError(): string | undefined;
	info(): any;
}

interface Wanted { model: string; thinking: string }

interface Options {
	hello?(): Record<string, unknown>;
	beforeDelivery?(delivery: Delivery): void;
	/** The first thing the session says after a delivery: its reply to the user. */
	onReply?(text: string, key: string): void;
	/** True while something in the background, such as a reviewer, will wake this session by itself. */
	waiting?(): boolean;
}

/** What the model said. A model with tools of its own (pi-acp) also leaves a line of text per tool it ran, marked `acp`. */
const wordsOf = (message: any) => message.content.filter((part: any) => part.type === "text" && !part.acp).map((part: any) => part.text).join("\n").trim();
const nameOf = (model: { provider: string; id: string } | undefined) => model && `${model.provider}/${model.id}`;

/**
 * The model this session has to use, when Pi may have started with another one: Pi silently takes a different provider's
 * model when the configured one is not listed yet (earendil-works/pi#8810).
 */
function expectedModel(ctx: ExtensionContext): string | undefined {
	// Pi itself refuses to start when a model named on its command line is missing.
	if (process.env.PI_BOT_MODEL_GIVEN) return;
	const used = ctx.sessionManager.getBranch().findLast((entry: any) => entry.type === "message" && entry.message.role === "assistant" && entry.message.provider !== "unknown" || entry.type === "custom" && entry.customType === MODEL_ENTRY) as any;
	if (used?.type === "custom") return used.data.model;
	if (used) return `${used.message.provider}/${used.message.model}`;
	const settings = SettingsManager.create(ctx.cwd);
	const [provider, model] = [settings.getDefaultProvider(), settings.getDefaultModel()];
	if (!provider || !model || settings.getEnabledModels()?.length && ctx.model?.provider !== "unknown") return;
	return `${provider}/${model}`;
}

/** Connects a partner's Pi session to the bot service: receives messages, confirms the ones the session stored, and reports when it is busy. */
export function connectSession(pi: ExtensionAPI, options: Options = {}): BotSession {
	const token = process.env.PI_BOT_TOKEN, socket = process.env.PI_BOT_AGENT_SOCK;
	if (!token || !socket) throw new Error("这个扩展由 bot 服务加载，不能单独使用");
	let link: ServiceLink | undefined, context: ExtensionContext | undefined, lastError: string | undefined, lastText: string | undefined, info: any, activityAt = 0;
	const unconfirmed = new Set<number>();
	let modelChecked = false, opening = 0, deliveries = Promise.resolve(), compactLater = false, modelLater: Wanted | undefined, replyTo: number | undefined;

	/** True once the session has its model. Checked until it is right, then never again: the user may switch in the terminal. */
	const modelReady = async (ctx: ExtensionContext): Promise<boolean> => {
		if (modelChecked) return true;
		const expected = expectedModel(ctx);
		const right = () => expected ? nameOf(ctx.model) === expected : !!ctx.model && ctx.model.provider !== "unknown";
		if (!right() && expected) {
			const at = expected.indexOf("/"), provider = expected.slice(0, at), id = expected.slice(at + 1);
			if (!ctx.modelRegistry.find(provider, id)) await ctx.modelRegistry.refresh({ providers: [provider], signal: AbortSignal.timeout(MODEL_WAIT_MS) }).catch(() => {});
			const model = ctx.modelRegistry.find(provider, id);
			if (model) await pi.setModel(model);
		}
		if (!right()) console.error(`pi-bot: 模型 ${expected ?? "（没有默认模型）"} 不可用，现在是 ${nameOf(ctx.model) ?? "无"}`);
		return modelChecked = right();
	};

	const storedIds = () => (context?.sessionManager.getEntries() ?? []).flatMap((entry: any) =>
		entry.type === "custom_message" && entry.customType === MESSAGE_TYPE ? [entry.details?.id] : []);

	const deliver = async (delivery: Delivery) => {
		if (!link || !context) return;
		if (!await modelReady(context)) {
			// Nothing was started, so the same message can be sent again.
			link?.tell("error", { message: "Unknown model" });
			return link?.report("activity", { busy: false });
		}
		if (!link) return;
		if (unconfirmed.has(delivery.id)) return; // still queued here
		if (storedIds().includes(delivery.id)) return link!.tell("delivered", { id: delivery.id });
		options.beforeDelivery?.(delivery);
		const message = { customType: MESSAGE_TYPE, content: delivery.text, display: true, details: { id: delivery.id, kind: delivery.kind, taskId: delivery.taskId } };
		unconfirmed.add(delivery.id);
		replyTo = delivery.id;
		pi.sendMessage(message, { triggerTurn: true, deliverAs: "steer" });
	};
	/** Changes the model while the session rests. Deliveries wait for it. */
	const change = (wanted: Wanted) => {
		if (context && !context.isIdle()) { modelLater = wanted; return; }
		modelLater = undefined;
		deliveries = deliveries.then(async () => {
			if (!context) return;
			const at = wanted.model.indexOf("/"), provider = wanted.model.slice(0, at), id = wanted.model.slice(at + 1);
			if (!context.modelRegistry.find(provider, id)) await context.modelRegistry.refresh({ providers: [provider], signal: AbortSignal.timeout(MODEL_WAIT_MS) }).catch(() => {});
			const model = context.modelRegistry.find(provider, id), ok = !!model && await pi.setModel(model);
			if (ok) { pi.setThinkingLevel(wanted.thinking as any); pi.appendEntry(MODEL_ENTRY, { model: wanted.model }); modelChecked = true; }
			link?.tell("switched", { wanted, ok, thinking: pi.getThinkingLevel() });
		}).catch((error) => console.error(error));
	};
	/** Sums the session up while it rests. Deliveries wait for the end of it. */
	const compact = () => {
		compactLater = !!context && !context.isIdle();
		if (compactLater) return;
		deliveries = deliveries.then(() => new Promise<void>((resolve) => {
			const done = (ok: boolean) => { link?.tell("compacted", { ok }); resolve(); };
			if (!context) return resolve();
			context.compact({ onComplete: () => done(true), onError: () => done(false) });
		}));
	};

	pi.on("session_start", (_event, ctx) => { context = ctx; });
	// Connect after every extension's session_start: a message delivered earlier would run without, for example, account pools.
	pi.on("resources_discover", (_event, ctx) => {
		link?.close();
		link = undefined;
		const turn = ++opening;
		void modelReady(ctx).then(() => { if (turn === opening) connect(ctx); });
	});
	const connect = (ctx: ExtensionContext) => {
		link = new ServiceLink(socket, () => ({
			token, sessionFile: ctx.sessionManager.getSessionFile(), sessionId: ctx.sessionManager.getSessionId(), pid: process.pid, idle: ctx.isIdle(), waiting: options.waiting?.() ?? false,
			delivered: storedIds(), queued: [...unconfirmed], model: nameOf(ctx.model), thinking: pi.getThinkingLevel(), last: lastText, ...options.hello?.(),
		}), (method, params) => {
			if (method === "ready") { info = params; if (params.model) change(params.model); }
			else if (method === "model") change(params);
			else if (method === "compact") compact();
			else if (method === "deliver") deliveries = deliveries.then(() => deliver(params)).catch((error) => console.error(error));
		});
	};
	pi.on("session_shutdown", () => { opening++; link?.close(); link = undefined; unconfirmed.clear(); });
	pi.on("message_end", (event) => {
		const message = event.message as any;
		if (message.role === "assistant") {
			lastError = message.stopReason === "error" ? message.errorMessage || "模型报错" : undefined;
			const said = wordsOf(message);
			lastText = said || lastText;
			if (said && replyTo !== undefined && !lastError) { options.onReply?.(said, String(replyTo)); replyTo = undefined; }
		}
		if (message.role === "custom" && message.customType === MESSAGE_TYPE && unconfirmed.delete(message.details?.id)) link?.tell("delivered", { id: message.details.id });
	});
	// Also what the user changes in the terminal.
	pi.on("model_select", (event) => { link?.report("activity", { model: nameOf(event.model) }); });
	pi.on("thinking_level_select", (event) => { link?.report("activity", { thinking: event.level }); });
	pi.on("agent_start", (_event, ctx) => { lastError = undefined; link?.report("activity", { busy: true, model: nameOf(ctx.model) }); });
	const active = () => {
		if (Date.now() - activityAt < ACTIVITY_MS) return;
		activityAt = Date.now();
		link?.report("activity", { context: context?.getContextUsage()?.percent ?? undefined });
	};
	pi.on("tool_execution_start", active);
	pi.on("tool_execution_end", active);
	pi.on("turn_end", active);
	pi.on("agent_settled", (event, ctx) => {
		// Settled handlers must return before Pi starts anything new, so the rest runs after them.
		setTimeout(() => {
			if (!ctx.isIdle()) return;
			if (!link || ctx.hasPendingMessages()) return;
			// Escape clears queued messages. The service sends them again.
			const lost = [...unconfirmed];
			unconfirmed.clear();
			if (modelLater) change(modelLater);
			link.report("activity", { busy: false, waiting: options.waiting?.() ?? false, aborted: event.aborted === true, lost, last: lastText, context: ctx.getContextUsage()?.percent ?? undefined });
			if (compactLater) compact();
		}, 0);
	});
	return {
		link: () => { if (!link) throw new Error("还没有连上 bot 服务"); return link; },
		context: () => context, lastError: () => lastError, info: () => info,
	};
}
