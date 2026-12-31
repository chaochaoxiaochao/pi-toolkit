import { randomUUID } from "node:crypto";
import { CacheRefresh, type CacheRefreshContext, type CacheRefreshPi } from "./cache-refresh.ts";
import { PiBoundaryDelivery, type CompletionEntry, type CompletionMessage } from "./delivery.ts";
import { SessionJobRuntime } from "./runtime.ts";

export const SESSION_JOB_BROKER_SYMBOL = Symbol.for("pi-toolkit-core/session-jobs");
export const SESSION_JOBS_PROTOCOL_VERSION = 1;

export const CACHE_REFRESH_ENTRY_TYPE = "toolkit-cache-refresh";

interface SessionManager {
	getSessionId(): string;
	getEntries?(): any[];
}

interface SessionContext extends CacheRefreshContext {
	cwd: string;
	sessionManager: SessionManager;
	ui: { notify(message: string, type?: "info" | "warning" | "error"): void };
}

type EventHandler = (event: any, context: SessionContext) => unknown;

export interface SessionJobExtensionAPI {
	on(event: string, handler: EventHandler): () => void;
	sendMessage(message: CompletionMessage, options: { triggerTurn: true; deliverAs: "steer" }): void;
	appendEntry?(customType: string, data?: unknown): void;
}

interface ActiveSession {
	manager: SessionManager;
	sessionId: string;
	generation: number;
	context: SessionContext;
	sendMessage: SessionJobExtensionAPI["sendMessage"];
	runtime: SessionJobRuntime;
	delivery: PiBoundaryDelivery;
	bindings: Map<symbol, { context: SessionContext; sendMessage: SessionJobExtensionAPI["sendMessage"] }>;
	boundaryOwner: symbol;
	clock?: SessionJobBindingOptions["clock"];
	cacheRefresh?: CacheRefresh;
	appendEntry?: SessionJobExtensionAPI["appendEntry"];
}

interface GlobalBroker {
	protocolVersion: number;
	generation: number;
	sessions: Map<SessionManager, ActiveSession>;
}

export interface SessionJobBinding {
	runtime(): SessionJobRuntime | undefined;
	requireRuntime(): SessionJobRuntime;
	hasPendingDeliveries(id?: string): boolean;
	enqueueDelivery(entry: CompletionEntry): void;
	suppressDelivery(id: string): void;
}

export interface SessionJobBindingOptions {
	clock?: {
		now?(): number;
		setTimeout(callback: () => void, delayMs: number): unknown;
		clearTimeout(handle: unknown): void;
	};
	/** Pi functions for refreshing the idle parent's prompt cache while background jobs run. */
	cacheRefresh?: CacheRefreshPi;
}

function hasRunningBackgroundJobs(active: ActiveSession): boolean {
	return active.runtime.list().some((job) => job.status === "running" && job.accepted && !job.foreground);
}

function createCacheRefresh(active: ActiveSession, pi: CacheRefreshPi, clock: SessionJobBindingOptions["clock"]): CacheRefresh {
	return new CacheRefresh({
		pi,
		context: () => active.context,
		hasBackgroundWork: () => hasRunningBackgroundJobs(active),
		record: (entry) => active.appendEntry?.(CACHE_REFRESH_ENTRY_TYPE, entry),
		...(clock ? { clock: {
			now: () => clock.now?.() ?? Date.now(),
			setTimeout: (callback, delayMs) => clock.setTimeout(callback, delayMs),
			clearTimeout: (handle) => clock.clearTimeout(handle),
		} } : {}),
	});
}

function globalBroker(): GlobalBroker {
	const root = globalThis as typeof globalThis & { [SESSION_JOB_BROKER_SYMBOL]?: GlobalBroker };
	const existing = root[SESSION_JOB_BROKER_SYMBOL];
	if (existing) {
		if (existing.protocolVersion !== SESSION_JOBS_PROTOCOL_VERSION) {
			throw new Error(`Session Job Runtime protocol mismatch: loaded v${existing.protocolVersion}, requested v${SESSION_JOBS_PROTOCOL_VERSION}`);
		}
		return existing;
	}
	const created: GlobalBroker = { protocolVersion: SESSION_JOBS_PROTOCOL_VERSION, generation: 0, sessions: new Map() };
	root[SESSION_JOB_BROKER_SYMBOL] = created;
	return created;
}

async function activate(broker: GlobalBroker, token: symbol, api: SessionJobExtensionAPI, context: SessionContext, options: SessionJobBindingOptions): Promise<ActiveSession> {
	const manager = context.sessionManager;
	const sessionId = manager.getSessionId();
	const current = broker.sessions.get(manager);
	if (current?.sessionId === sessionId) {
		if (options.clock && current.clock !== options.clock) throw new Error("Session Job Runtime clock conflicts with an existing binding");
		const target = { context, sendMessage: api.sendMessage.bind(api) };
		current.bindings.set(token, target);
		if (options.cacheRefresh && !current.cacheRefresh) {
			current.appendEntry = api.appendEntry?.bind(api);
			current.cacheRefresh = createCacheRefresh(current, options.cacheRefresh, current.clock);
		}
		if (current.boundaryOwner === token) {
			current.context = target.context;
			current.sendMessage = target.sendMessage;
		}
		return current;
	}
	if (current) {
		broker.sessions.delete(manager);
		current.cacheRefresh?.close();
		await current.runtime.shutdown("Pi session changed");
	}
	const generation = ++broker.generation;
	let active: ActiveSession;
	const delivery = new PiBoundaryDelivery({
		clock: options.clock ?? {
			setTimeout: (callback, delay) => setTimeout(callback, delay),
			clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
		},
		host: {
			isIdle: () => broker.sessions.get(manager) === active && active.context.isIdle(),
			send: (message) => {
				if (broker.sessions.get(manager) !== active) throw new Error("Session Job Runtime delivery belongs to an inactive session");
				active.sendMessage(message, { triggerTurn: true, deliverAs: "steer" });
			},
			reportError: (message) => {
				if (broker.sessions.get(manager) === active) active.context.ui.notify(message, "error");
			},
		},
	});
	const runtime = new SessionJobRuntime({
		ownerId: `${sessionId}:${generation}:${randomUUID()}`,
		delivery,
		onChange: () => active?.cacheRefresh?.reconcile(),
	});
	active = {
		manager,
		sessionId,
		generation,
		context,
		sendMessage: api.sendMessage.bind(api),
		runtime,
		delivery,
		bindings: new Map([[token, { context, sendMessage: api.sendMessage.bind(api) }]]),
		boundaryOwner: token,
		clock: options.clock,
		appendEntry: api.appendEntry?.bind(api),
	};
	if (options.cacheRefresh) active.cacheRefresh = createCacheRefresh(active, options.cacheRefresh, options.clock);
	broker.sessions.set(manager, active);
	return active;
}

async function deactivate(broker: GlobalBroker, active: ActiveSession): Promise<void> {
	if (broker.sessions.get(active.manager) !== active) return;
	broker.sessions.delete(active.manager);
	active.cacheRefresh?.close();
	await active.runtime.shutdown("Pi session closed");
}

async function detach(broker: GlobalBroker, active: ActiveSession, token: symbol, closeDelivery: boolean): Promise<void> {
	if (closeDelivery) active.delivery.close();
	active.bindings.delete(token);
	if (active.bindings.size === 0) {
		await deactivate(broker, active);
		return;
	}
	if (active.boundaryOwner !== token) return;
	const [nextToken, target] = active.bindings.entries().next().value as [symbol, { context: SessionContext; sendMessage: SessionJobExtensionAPI["sendMessage"] }];
	active.boundaryOwner = nextToken;
	active.context = target.context;
	active.sendMessage = target.sendMessage;
}

function boundaryResult(message: CompletionMessage | undefined, entries: unknown[]): unknown {
	if (!message) return undefined;
	return {
		entries: [...entries, { type: "custom_message", ...message }],
		continue: true,
	};
}

export function hasActiveSessionJobs(sessionManager: SessionManager): boolean {
	const root = globalThis as typeof globalThis & { [SESSION_JOB_BROKER_SYMBOL]?: GlobalBroker };
	const broker = root[SESSION_JOB_BROKER_SYMBOL];
	if (!broker) return false;
	if (broker.protocolVersion !== SESSION_JOBS_PROTOCOL_VERSION) {
		throw new Error(`Session Job Runtime protocol mismatch: loaded v${broker.protocolVersion}, requested v${SESSION_JOBS_PROTOCOL_VERSION}`);
	}
	const active = broker.sessions.get(sessionManager);
	if (!active || active.sessionId !== sessionManager.getSessionId()) return false;
	return active.delivery.hasPending() || hasRunningBackgroundJobs(active);
}

export function bindSessionJobRuntime(api: SessionJobExtensionAPI, options: SessionJobBindingOptions = {}): SessionJobBinding {
	const broker = globalBroker();
	const token = Symbol("session-job-binding");
	let bound: ActiveSession | undefined;
	const current = () => bound && broker.sessions.get(bound.manager) === bound && bound.bindings.has(token) ? bound : undefined;
	api.on("session_start", async (_event, context) => {
		const previous = current();
		if (previous && previous.manager !== context.sessionManager) await detach(broker, previous, token, false);
		bound = await activate(broker, token, api, context, options);
	});
	api.on("session_shutdown", async () => {
		const active = current();
		bound = undefined;
		if (!active) return;
		await detach(broker, active, token, true);
	});
	const boundary = (event: { outcome: "completed" | "aborted" | "error"; entries?: unknown[] }) => {
		const active = current();
		if (!active || active.boundaryOwner !== token) return;
		return boundaryResult(active.delivery.onTurnBoundary(event.outcome), event.entries ?? []);
	};
	api.on("turn_end", boundary);
	api.on("agent_before_settle", boundary);
	api.on("before_agent_start", (event: { messageType?: string }) => {
		const active = current();
		if (!active || active.boundaryOwner !== token || event.messageType !== "user") return;
		const message = active.delivery.onUserPrompt();
		return message ? { message } : undefined;
	});
	api.on("agent_settled", (event: { aborted?: boolean }) => {
		const active = current();
		if (active?.boundaryOwner !== token) return;
		active.delivery.onSettled(event.aborted === true);
		active.cacheRefresh?.reconcile();
	});
	const cacheOwner = () => {
		const active = current();
		return active?.boundaryOwner === token ? active.cacheRefresh : undefined;
	};
	api.on("context_with_system", (event: { messages: unknown[] }) => { cacheOwner()?.onContext(event.messages); });
	api.on("before_provider_request", (event: { payload: unknown }, context) => { cacheOwner()?.onProviderRequest(event.payload, context); });
	api.on("agent_start", () => { cacheOwner()?.onAgentStart(); });
	return {
		runtime: () => current()?.runtime,
		requireRuntime: () => {
			const runtime = current()?.runtime;
			if (!runtime) throw new Error("Session Job Runtime is not ready");
			return runtime;
		},
		hasPendingDeliveries: (id) => current()?.delivery.hasPending(id) ?? false,
		enqueueDelivery: (entry) => {
			const delivery = current()?.delivery;
			if (!delivery) throw new Error("Session Job Runtime is not ready");
			delivery.enqueue(entry);
		},
		suppressDelivery: (id) => current()?.delivery.suppress(id),
	};
}
