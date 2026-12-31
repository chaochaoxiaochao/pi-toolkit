import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Delivery, ServiceLink } from "./link.ts";

export const MESSAGE_TYPE = "pi-bot";
const DELIVERED_ENTRY = "pi-bot-delivered";
const ACTIVITY_MS = 5000;

export interface BotSession {
	link(): ServiceLink;
	context(): ExtensionContext | undefined;
	lastError(): string | undefined;
	rules(): { id: number; text: string }[];
	info(): any;
}

interface Options {
	hello?(): Record<string, unknown>;
	beforeDelivery?(delivery: Delivery): void;
	/** Work to finish before the service may send the next message, such as compaction. */
	beforeIdle?(ctx: ExtensionContext): Promise<void>;
	/** True while something in the background, such as a reviewer, will wake this session by itself. */
	waiting?(): boolean;
}

/** Connects a Pi session to the bot service: receives messages, confirms the ones the session stored, and reports when it is busy. */
export function connectSession(pi: ExtensionAPI, options: Options = {}): BotSession {
	const token = process.env.PI_BOT_TOKEN, socket = process.env.PI_BOT_AGENT_SOCK;
	if (!token || !socket) throw new Error("这个扩展由 bot 服务加载，不能单独使用");
	let link: ServiceLink | undefined, context: ExtensionContext | undefined, lastError: string | undefined, info: any, activityAt = 0;
	let rules: { id: number; text: string }[] = [];
	const unconfirmed = new Set<number>();

	const storedIds = () => (context?.sessionManager.getEntries() ?? []).flatMap((entry: any) =>
		entry.type === "custom" && entry.customType === DELIVERED_ENTRY ? [entry.data.id]
			: entry.type === "custom_message" && entry.customType === MESSAGE_TYPE ? [entry.details?.id] : []);

	const deliver = (delivery: Delivery) => {
		const idle = context!.isIdle();
		if (unconfirmed.has(delivery.id) || storedIds().includes(delivery.id)) return link!.tell("delivered", { id: delivery.id });
		options.beforeDelivery?.(delivery);
		if (delivery.kind === "said") {
			// The user's own words stay a real user message.
			pi.appendEntry(DELIVERED_ENTRY, { id: delivery.id });
			pi.sendUserMessage(delivery.text, idle ? undefined : { deliverAs: "steer" });
			return link!.tell("delivered", { id: delivery.id });
		}
		const message = { customType: MESSAGE_TYPE, content: delivery.text, display: true, details: { id: delivery.id, kind: delivery.kind, taskId: delivery.taskId } };
		if (delivery.kind === "note") {
			pi.sendMessage(message, { triggerTurn: false });
			return link!.tell("delivered", { id: delivery.id });
		}
		unconfirmed.add(delivery.id);
		pi.sendMessage(message, { triggerTurn: true, deliverAs: delivery.kind === "wake" ? "followUp" : "steer" });
	};

	pi.on("session_start", (_event, ctx) => { context = ctx; });
	// Connect after every extension's session_start: a message delivered earlier would run without, for example, account pools.
	pi.on("resources_discover", (_event, ctx) => {
		link?.close();
		link = new ServiceLink(socket, () => ({
			token, sessionFile: ctx.sessionManager.getSessionFile(), sessionId: ctx.sessionManager.getSessionId(), pid: process.pid, idle: ctx.isIdle(), waiting: options.waiting?.() ?? false,
			delivered: [...storedIds(), ...unconfirmed], ...options.hello?.(),
		}), (method, params) => {
			if (method === "ready") { info = params; rules = params.rules; }
			else if (method === "rules") rules = params.rules;
			else if (method === "deliver") deliver(params);
		});
	});
	pi.on("session_shutdown", () => { link?.close(); link = undefined; unconfirmed.clear(); });
	pi.on("message_end", (event) => {
		const message = event.message as any;
		if (message.role === "assistant") lastError = message.stopReason === "error" ? message.errorMessage || "模型报错" : undefined;
		if (message.role === "custom" && message.customType === MESSAGE_TYPE && unconfirmed.delete(message.details?.id)) link?.tell("delivered", { id: message.details.id });
	});
	if (process.env.PI_BOT_ROLE !== "partner") pi.on("message_end", (event) => {
		// The session file is written after this event; the phone reads it from there.
		if (event.message.role === "user" || event.message.role === "assistant") setTimeout(() => link?.report("said"), 150);
	});
	pi.on("agent_start", () => { lastError = undefined; link?.report("activity", { busy: true }); });
	const active = () => {
		if (Date.now() - activityAt < ACTIVITY_MS) return;
		activityAt = Date.now();
		link?.report("activity");
	};
	pi.on("tool_execution_start", active);
	pi.on("tool_execution_end", active);
	pi.on("turn_end", active);
	pi.on("agent_settled", (event, ctx) => {
		// Settled handlers must return before Pi starts anything new, so the rest runs after them.
		setTimeout(async () => {
			if (!ctx.isIdle()) return;
			await options.beforeIdle?.(ctx);
			if (!link || !ctx.isIdle() || ctx.hasPendingMessages()) return;
			// Escape clears queued messages. The service sends them again.
			const lost = [...unconfirmed];
			unconfirmed.clear();
			link.report("activity", { busy: false, waiting: options.waiting?.() ?? false, aborted: event.aborted === true, lost, ...(lastError ? { error: lastError } : {}) });
		}, 0);
	});
	return {
		link: () => { if (!link) throw new Error("还没有连上 bot 服务"); return link; },
		context: () => context, lastError: () => lastError, rules: () => rules, info: () => info,
	};
}
