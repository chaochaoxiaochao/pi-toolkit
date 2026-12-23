/**
 * Keeps the parent's prompt cache warm while it is idle and background jobs run, past
 * Pi's own idle warming window. A refresh repeats the parent's last provider request
 * with a minimal output cap, the way Pi's cache warmer does, and adds nothing to the
 * conversation.
 */

/** Pi functions the refresh needs; passed in so Core does not import Pi. */
export interface CacheRefreshPi {
	convertToLlm(messages: any[]): any[];
	getPromptCacheTtlMs(model: any, options?: any): number | undefined;
	getCacheWarmingDelayMs(ttlMs: number): number | undefined;
	getCacheWarmingRequestOptions(options: any, signal: AbortSignal): any;
	isCacheWarmingReplayable(model: any, options?: any): boolean;
	evaluateCacheWarming(model: any, promptTokens: number, phase: "idle" | "streaming"): { warmCost: number; missCost: number; economicsAvailable: boolean };
	/** Pi's idle warming window after a real request (`CACHE_WARMING_MAX_IDLE_AGE_MS`). */
	idleWarmingLimitMs: number;
}

/**
 * Picks the refresh functions from Pi's `pi-ai` and `pi-coding-agent` modules. Returns undefined on a
 * Pi without cache warming exports; callers then keep their previous behavior.
 */
export function cacheRefreshFromPi(ai: Record<string, any>, codingAgent: Record<string, any>): CacheRefreshPi | undefined {
	const functions = ["getPromptCacheTtlMs", "getCacheWarmingDelayMs", "getCacheWarmingRequestOptions", "isCacheWarmingReplayable", "evaluateCacheWarming"];
	if (functions.some((name) => typeof ai[name] !== "function") || typeof ai.CACHE_WARMING_MAX_IDLE_AGE_MS !== "number" || typeof codingAgent.convertToLlm !== "function") return undefined;
	return {
		convertToLlm: codingAgent.convertToLlm,
		getPromptCacheTtlMs: ai.getPromptCacheTtlMs,
		getCacheWarmingDelayMs: ai.getCacheWarmingDelayMs,
		getCacheWarmingRequestOptions: ai.getCacheWarmingRequestOptions,
		isCacheWarmingReplayable: ai.isCacheWarmingReplayable,
		evaluateCacheWarming: ai.evaluateCacheWarming,
		idleWarmingLimitMs: ai.CACHE_WARMING_MAX_IDLE_AGE_MS,
	};
}

export interface CacheRefreshContext {
	isIdle(): boolean;
	model?: any;
	thinkingLevel?: string;
	modelRegistry?: { streamSimple(model: any, context: any, options: any): { result(): Promise<any> } };
	sessionManager: { getSessionId(): string; getEntries?(): any[] };
}

export interface CacheRefreshClock {
	now(): number;
	setTimeout(callback: () => void, delayMs: number): unknown;
	clearTimeout(handle: unknown): void;
}

export interface CacheRefreshOptions {
	pi: CacheRefreshPi;
	context(): CacheRefreshContext;
	hasBackgroundWork(): boolean;
	record(entry: CacheRefreshRecord): void;
	clock?: CacheRefreshClock;
}

export interface CacheRefreshRecord {
	provider: string;
	model: string;
	usage: unknown;
}

interface CapturedRequest {
	messages: any[];
	payload: Record<string, unknown>;
	model: any;
	reasoning?: string;
	sessionId: string;
	sentAt: number;
	touchedAt: number;
}

const OUTPUT_CAP_FIELDS = ["max_output_tokens", "max_tokens"];
const systemClock: CacheRefreshClock = {
	now: () => Date.now(),
	setTimeout: (callback, delayMs) => {
		const handle = setTimeout(callback, delayMs);
		handle.unref?.();
		return handle;
	},
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class CacheRefresh {
	private readonly options: CacheRefreshOptions;
	private readonly clock: CacheRefreshClock;
	private pendingMessages?: any[];
	private request?: CapturedRequest;
	private spent = 0;
	private stopped?: string;
	private timer?: unknown;
	private controller?: AbortController;
	private closed = false;

	constructor(options: CacheRefreshOptions) {
		this.options = options;
		this.clock = options.clock ?? systemClock;
	}

	/** True while a hidden refresh is scheduled or in flight for the current idle period. */
	get active(): boolean {
		return this.timer !== undefined || this.controller !== undefined;
	}

	/** Why refreshing is not active, for diagnostics. */
	get stopReason(): string | undefined {
		return this.active ? undefined : this.stopped;
	}

	onContext(messages: any[]): void {
		this.pendingMessages = messages.slice();
	}

	onProviderRequest(payload: unknown, context: CacheRefreshContext): void {
		const messages = this.pendingMessages;
		this.pendingMessages = undefined;
		// Requests without a preceding session context, such as compaction, are not the parent's cache entry.
		if (!messages || !payload || typeof payload !== "object" || !context.model) return;
		this.cancel();
		const now = this.clock.now();
		this.request = {
			messages,
			payload: payload as Record<string, unknown>,
			model: context.model,
			reasoning: context.thinkingLevel,
			sessionId: context.sessionManager.getSessionId(),
			sentAt: now,
			touchedAt: now,
		};
		this.spent = 0;
		this.stopped = undefined;
	}

	/** A new agent run sends real requests, and Pi warms while it streams. */
	onAgentStart(): void {
		this.cancel();
	}

	/** Re-evaluate after the parent settles or background jobs change. */
	reconcile(): void {
		if (this.closed || this.active) {
			if (this.timer !== undefined && !this.eligible()) this.cancel();
			return;
		}
		if (this.eligible()) this.schedule();
	}

	close(): void {
		this.closed = true;
		this.cancel();
		this.request = undefined;
	}

	private eligible(): boolean {
		return this.request !== undefined && this.stopped === undefined && this.options.hasBackgroundWork() && this.options.context().isIdle();
	}

	private cancel(): void {
		if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
		this.timer = undefined;
		this.controller?.abort();
		this.controller = undefined;
	}

	private stop(reason: string): void {
		this.cancel();
		this.stopped = reason;
	}

	private timing(request: CapturedRequest): { delayMs: number; ttlMs: number } | undefined {
		const { pi } = this.options;
		if (!pi.isCacheWarmingReplayable(request.model, { reasoning: request.reasoning })) {
			this.stop("request cannot be replayed safely");
			return undefined;
		}
		const ttlMs = pi.getPromptCacheTtlMs(request.model, {});
		const delayMs = ttlMs === undefined ? undefined : pi.getCacheWarmingDelayMs(ttlMs);
		if (ttlMs === undefined || delayMs === undefined) {
			this.stop("cache lifetime unavailable");
			return undefined;
		}
		return { delayMs, ttlMs };
	}

	/** The latest moment the cache entry was read: the real request, our refreshes, or Pi's own warming. */
	private lastTouch(request: CapturedRequest): number {
		let touched = request.touchedAt;
		const entries = this.options.context().sessionManager.getEntries?.() ?? [];
		for (let index = entries.length - 1; index >= 0; index--) {
			const entry = entries[index];
			if (entry?.type === "message") break;
			if (entry?.type === "usage" && entry.kind === "cache_warm") {
				const at = Date.parse(entry.timestamp);
				if (Number.isFinite(at) && at > touched) touched = at;
				break;
			}
		}
		return touched;
	}

	private schedule(): void {
		const request = this.request!;
		const timing = this.timing(request);
		if (!timing) return;
		const touch = this.lastTouch(request);
		const dueAt = touch + timing.delayMs;
		// When Pi's own idle warming still covers this refresh, give it the first turn; the
		// check after it sees Pi's cache_warm entry and restarts from there.
		const piWarmsFirst = touch === request.sentAt && dueAt <= request.sentAt + this.options.pi.idleWarmingLimitMs;
		const fireAt = dueAt + (piWarmsFirst ? (timing.ttlMs - timing.delayMs) / 4 : 0);
		this.timer = this.clock.setTimeout(() => {
			this.timer = undefined;
			void this.refresh(request, touch, timing);
		}, Math.max(0, fireAt - this.clock.now()));
	}

	private async refresh(request: CapturedRequest, touch: number, timing: { delayMs: number; ttlMs: number }): Promise<void> {
		if (this.request !== request || !this.eligible()) return;
		const now = this.clock.now();
		if (this.lastTouch(request) > touch) {
			this.schedule();
			return;
		}
		// A refresh after the entry has likely expired is a full-price write, not a warm.
		if (now > touch + timing.delayMs + (timing.ttlMs - timing.delayMs) / 2) {
			this.stop("refresh deadline missed");
			return;
		}
		const economics = this.options.pi.evaluateCacheWarming(request.model, promptTokens(this.options.context().sessionManager.getEntries?.() ?? []), "streaming");
		if (!economics.economicsAvailable) {
			this.stop("cache economics unavailable");
			return;
		}
		if (this.spent + economics.warmCost > economics.missCost) {
			this.stop("refresh budget reached");
			return;
		}
		const registry = this.options.context().modelRegistry;
		if (!registry) {
			this.stop("model registry unavailable");
			return;
		}
		const controller = new AbortController();
		this.controller = controller;
		let message: any;
		try {
			const options = {
				...this.options.pi.getCacheWarmingRequestOptions({ reasoning: request.reasoning, sessionId: request.sessionId }, controller.signal),
				// Send the parent's final payload so other extensions' payload edits are repeated too; only the output cap differs.
				onPayload: (built: Record<string, unknown>) => replayPayload(request.payload, built),
			};
			message = await registry.streamSimple(request.model, { messages: this.options.pi.convertToLlm(request.messages) }, options).result();
		} catch (error) {
			message = { stopReason: "error", errorMessage: error instanceof Error ? error.message : String(error) };
		}
		if (this.controller !== controller) return;
		this.controller = undefined;
		if (message.stopReason === "aborted") return;
		if (message.stopReason === "error") {
			this.stop(`refresh failed: ${message.errorMessage ?? "unknown error"}`);
			return;
		}
		this.options.record({ provider: message.provider ?? request.model.provider, model: message.responseModel ?? message.model ?? request.model.id, usage: message.usage });
		this.spent += economics.warmCost;
		const usage = message.usage ?? {};
		const prompt = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		if (prompt === 0 || (usage.cacheRead ?? 0) < prompt / 2) {
			this.stop("refresh missed the cache");
			return;
		}
		request.touchedAt = this.clock.now();
		if (this.eligible()) this.schedule();
	}
}

/**
 * Copies the refresh's output cap from the payload Pi built into the captured payload. Covers
 * top-level caps (OpenAI Responses, Anthropic Messages) and an `options.maxTokens` envelope
 * (Claude Cage). Without a matching cap field the built payload is sent unchanged, so a refresh
 * never runs with the parent's full output budget.
 */
function replayPayload(captured: Record<string, unknown>, built: Record<string, unknown>): Record<string, unknown> {
	const payload: Record<string, unknown> = { ...captured };
	let capped = false;
	for (const field of OUTPUT_CAP_FIELDS) {
		if (!(field in built)) continue;
		if (!(field in captured)) return built;
		payload[field] = built[field];
		capped = true;
	}
	const builtOptions = built.options;
	const capturedOptions = captured.options;
	if (isRecord(builtOptions) && "maxTokens" in builtOptions) {
		if (!isRecord(capturedOptions)) return built;
		payload.options = { ...capturedOptions, maxTokens: builtOptions.maxTokens };
		capped = true;
	}
	return capped ? payload : built;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Prompt size of the most recent real request on the branch, as the provider reported it. */
function promptTokens(entries: any[]): number {
	for (let index = entries.length - 1; index >= 0; index--) {
		const message = entries[index]?.type === "message" ? entries[index].message : undefined;
		if (message?.role !== "assistant" || !message.usage) continue;
		return (message.usage.input ?? 0) + (message.usage.cacheRead ?? 0) + (message.usage.cacheWrite ?? 0);
	}
	return 0;
}
