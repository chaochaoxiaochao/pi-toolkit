export interface DeliveryClock {
	setTimeout(callback: () => void, delayMs: number): unknown;
	clearTimeout(handle: unknown): void;
}

export interface CompletionMessage {
	customType: string;
	content: string;
	display: boolean;
	details: Record<string, unknown>;
}

export type DeliveryRender = (entries: readonly CompletionEntry[]) => CompletionMessage;

export interface CompletionEntry {
	id: string;
	group: string;
	payload: unknown;
	render: DeliveryRender;
}

export interface DeliveryHost {
	isIdle(): boolean;
	send(message: CompletionMessage): void;
	reportError(message: string): void;
}

const RETRY_MAX_MS = 30_000;
const DEFAULT_MAX_BYTES = 16 * 1024;

export class PiBoundaryDelivery {
	private readonly host: DeliveryHost;
	private readonly clock: DeliveryClock;
	private readonly maxBytes: number;
	private readonly pending = new Map<string, CompletionEntry>();
	private readonly consumed = new Set<string>();
	private readonly suppressed = new Set<string>();
	private timer?: unknown;
	private retryMs = 0;
	private interrupted = false;
	private completedNormally = true;
	private closed = false;

	constructor(options: { host: DeliveryHost; clock: DeliveryClock; maxBytes?: number }) {
		this.host = options.host;
		this.clock = options.clock;
		this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
		if (!Number.isInteger(this.maxBytes) || this.maxBytes <= 0) throw new Error("Delivery maxBytes must be a positive integer");
	}

	enqueue(entry: CompletionEntry): void {
		if (this.closed || this.consumed.has(entry.id) || this.suppressed.has(entry.id)) return;
		if (this.pending.has(entry.id)) throw new Error(`Completion '${entry.id}' is already pending`);
		this.pending.set(entry.id, entry);
		this.schedule();
	}

	suppress(id: string): void {
		this.suppressed.add(id);
		this.pending.delete(id);
		if (this.pending.size === 0) this.clearTimer();
	}

	consume(id: string): boolean {
		if (this.consumed.has(id)) return false;
		this.consumed.add(id);
		const removed = this.pending.delete(id);
		if (this.pending.size === 0) this.clearTimer();
		return removed;
	}

	hasPending(id?: string): boolean {
		return id === undefined ? this.pending.size > 0 : this.pending.has(id);
	}

	onTurnBoundary(outcome: "completed" | "aborted" | "error"): CompletionMessage | undefined {
		this.completedNormally = outcome === "completed";
		if (outcome === "aborted") {
			this.interrupted = true;
			this.clearTimer();
			return undefined;
		}
		if (outcome !== "completed" || this.interrupted) {
			this.clearTimer();
			return undefined;
		}
		return this.take();
	}

	onUserPrompt(): CompletionMessage | undefined {
		this.interrupted = false;
		this.completedNormally = true;
		return this.take();
	}

	onSettled(aborted: boolean): void {
		if (aborted) {
			this.interrupted = true;
			this.clearTimer();
			return;
		}
		if (!this.completedNormally) return;
		this.schedule();
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.clearTimer();
		this.pending.clear();
	}

	private schedule(delay = 0): void {
		if (this.closed || this.interrupted || !this.completedNormally || this.timer !== undefined || this.pending.size === 0) return;
		this.timer = this.clock.setTimeout(() => {
			this.timer = undefined;
			if (this.closed || this.interrupted || !this.completedNormally || this.pending.size === 0) return;
			if (!this.host.isIdle()) {
				this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs === 0 ? 1_000 : this.retryMs * 2);
				this.schedule(this.retryMs);
				return;
			}
			let selected: { message: CompletionMessage; entries: CompletionEntry[] } | undefined;
			try {
				selected = this.takeWithEntries();
				if (!selected) return;
				this.host.send(selected.message);
				this.retryMs = 0;
				if (this.pending.size > 0) this.schedule();
			} catch (error) {
				for (const entry of selected?.entries ?? []) {
					this.consumed.delete(entry.id);
					this.pending.set(entry.id, entry);
				}
				this.host.reportError(`Background completion delivery failed: ${error instanceof Error ? error.message : String(error)}`);
				this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs === 0 ? 1_000 : this.retryMs * 2);
				this.schedule(this.retryMs);
			}
		}, delay);
	}

	private clearTimer(): void {
		if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
		this.timer = undefined;
	}

	private take(): CompletionMessage | undefined {
		const selected = this.takeWithEntries();
		if (selected) this.retryMs = 0;
		return selected?.message;
	}

	private takeWithEntries(): { message: CompletionMessage; entries: CompletionEntry[] } | undefined {
		if (this.closed || this.interrupted || this.pending.size === 0) return undefined;
		this.clearTimer();
		while (this.pending.size > 0) {
			const first = this.pending.values().next().value as CompletionEntry;
			const candidates = [...this.pending.values()].filter((entry) => entry.group === first.group);
			const selected: CompletionEntry[] = [];
			let message: CompletionMessage | undefined;
			let candidate: CompletionEntry | undefined;
			try {
				for (candidate of candidates) {
					const next = [...selected, candidate];
					const rendered = first.render(next);
					if (!rendered) throw new Error(`Completion '${candidate.id}' renderer returned no message`);
					const bytes = Buffer.byteLength(rendered.content, "utf8");
					if (selected.length > 0 && bytes > this.maxBytes) break;
					if (selected.length === 0 && bytes > this.maxBytes) throw new Error(`Completion '${candidate.id}' exceeds the delivery byte limit`);
					selected.push(candidate);
					message = rendered;
				}
			} catch (error) {
				const failed = selected.length === 0 ? first : candidate!;
				this.pending.delete(failed.id);
				this.consumed.add(failed.id);
				this.host.reportError(error instanceof Error ? error.message : String(error));
				continue;
			}
			if (!message) throw new Error(`Completion '${first.id}' renderer returned no message`);
			for (const entry of selected) {
				this.pending.delete(entry.id);
				this.consumed.add(entry.id);
			}
			return { message, entries: selected };
		}
		return undefined;
	}
}
