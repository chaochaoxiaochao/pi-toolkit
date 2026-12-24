import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { formatSize, truncateTail } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import type { AdoptedExecution, BackgroundTasks, Clock, TaskSnapshot } from "./background-tasks.ts";

export type PromotionReason = "auto_timeout" | "manual" | "user_steer";

export const PROMOTION_SNIPPET_MAX_LINES = 20;
export const PROMOTION_SNIPPET_MAX_BYTES = 2 * 1024;
const SPOOL_RAM_LIMIT = 256 * 1024;
const SPILL_READ_CHUNK = 64 * 1024;

/** Internal control-flow error used to hand a live foreground bash call back to the wrapper on promotion. */
export class PromotedToBackgroundError extends Error {
	readonly task: TaskSnapshot;
	readonly reason: PromotionReason;
	readonly snippet: string;
	constructor(task: TaskSnapshot, reason: PromotionReason, snippet: string) {
		super(`Promoted to background task ${task.id}`);
		this.name = "PromotedToBackgroundError";
		this.task = task;
		this.reason = reason;
		this.snippet = snippet;
	}
}

/**
 * Lossless raw-byte buffer for a running foreground shell.
 * Keeps up to 256 KiB in RAM, then spills to an owner-only temp file so long foreground runs
 * stay bounded in memory while still handing off every byte without gaps on background promotion.
 */
export class SpoolBuffer {
	private readonly root: string;
	private chunks: Buffer[] = [];
	private ramBytes = 0;
	private spillBytes = 0;
	private spillDir?: string;
	private spillPath?: string;
	private spillFd?: number;
	private disposed = false;
	captureLost = false;

	constructor(root = tmpdir()) {
		this.root = root;
	}

	append(data: Buffer): void {
		if (this.disposed || data.length === 0) return;
		if (this.spillFd !== undefined) {
			this.writeSpill(data);
			return;
		}
		if (this.ramBytes + data.length <= SPOOL_RAM_LIMIT) {
			this.chunks.push(Buffer.from(data));
			this.ramBytes += data.length;
			return;
		}
		this.spillToDisk();
		if (this.spillFd !== undefined) this.writeSpill(data);
	}

	/** Drain all accumulated bytes into `sink` and clean up any spill file. */
	drain(sink: (data: Buffer) => void): void {
		if (this.disposed) return;
		this.disposed = true;
		if (this.spillFd !== undefined) {
			try { closeSync(this.spillFd); }
			catch { this.captureLost = true; }
			this.spillFd = undefined;
		}
		try {
			if (this.spillPath) {
				let fd: number | undefined;
				try {
					fd = openSync(this.spillPath, "r");
					const buffer = Buffer.allocUnsafe(SPILL_READ_CHUNK);
					for (;;) {
						const count = readSync(fd, buffer, 0, buffer.length, null);
						if (count === 0) break;
						sink(buffer.subarray(0, count));
					}
				} catch {
					this.captureLost = true;
				} finally {
					if (fd !== undefined) {
						try { closeSync(fd); } catch {}
					}
				}
			} else {
				for (const chunk of this.chunks) sink(chunk);
			}
		} finally {
			this.chunks = [];
			this.ramBytes = 0;
			this.spillBytes = 0;
			this.cleanupSpill();
		}
	}

	/** Bounded UTF-8 preview of recent foreground output for the promotion tool result. */
	preview(): string {
		let text = "";
		if (this.spillPath) {
			let fd: number | undefined;
			try {
				fd = openSync(this.spillPath, "r");
				const buffer = Buffer.allocUnsafe(PROMOTION_SNIPPET_MAX_BYTES * 4);
				// Read the tail of the spill file without loading it all into RAM.
				const size = this.spillBytes;
				const start = Math.max(0, size - buffer.length);
				const length = size - start;
				if (length > 0) {
					let offset = 0;
					while (offset < length) {
						const count = readSync(fd, buffer, offset, length - offset, start + offset);
						if (count === 0) break;
						offset += count;
					}
					let first = 0;
					while (first < offset && (buffer[first] & 0xc0) === 0x80) first++;
					text = buffer.subarray(first, offset).toString("utf8");
				}
			} catch {
				return "";
			} finally {
				if (fd !== undefined) {
					try { closeSync(fd); } catch {}
				}
			}
		} else if (this.chunks.length > 0) {
			text = Buffer.concat(this.chunks).toString("utf8");
		}
		if (!text.trim()) return "";
		const clean = stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f\uFFF9-\uFFFB]/g, "");
		const truncated = truncateTail(clean, { maxLines: PROMOTION_SNIPPET_MAX_LINES, maxBytes: PROMOTION_SNIPPET_MAX_BYTES });
		if (!truncated.content) return "";
		if (!truncated.truncated) return truncated.content;
		return `[Showing last ${truncated.outputLines} lines (${formatSize(truncated.outputBytes)})]\n${truncated.content}`;
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.chunks = [];
		this.ramBytes = 0;
		this.spillBytes = 0;
		if (this.spillFd !== undefined) {
			try { closeSync(this.spillFd); } catch {}
			this.spillFd = undefined;
		}
		this.cleanupSpill();
	}

	private spillToDisk(): void {
		try {
			this.spillDir = mkdtempSync(join(this.root, "pi-bg-spool-"));
			this.spillPath = join(this.spillDir, "stdout.bin");
			this.spillFd = openSync(this.spillPath, "wx", 0o600);
			const buffered = this.chunks;
			this.chunks = [];
			this.ramBytes = 0;
			this.spillBytes = 0;
			for (const chunk of buffered) this.writeSpill(chunk);
		} catch {
			// Fall back to keeping a bounded RAM tail; captureLost flags incomplete capture if promoted.
			this.captureLost = true;
			this.cleanupSpill();
			this.trimRamTail();
		}
	}

	private writeSpill(data: Buffer): void {
		if (this.spillFd === undefined) return;
		try {
			let offset = 0;
			while (offset < data.length) {
				const written = writeSync(this.spillFd, data, offset, data.length - offset);
				if (written <= 0) throw new Error("Short spool write");
				offset += written;
			}
			this.spillBytes += data.length;
		} catch {
			this.captureLost = true;
			try { closeSync(this.spillFd); } catch {}
			this.spillFd = undefined;
		}
	}

	private trimRamTail(): void {
		while (this.chunks.length > 1 && this.ramBytes > SPOOL_RAM_LIMIT) {
			const dropped = this.chunks.shift()!;
			this.ramBytes -= dropped.length;
		}
	}

	private cleanupSpill(): void {
		if (!this.spillDir) return;
		try { rmSync(this.spillDir, { recursive: true, force: true }); } catch {}
		this.spillDir = undefined;
		this.spillPath = undefined;
	}
}

export interface ForegroundRunController {
	readonly startedAt: number;
	readonly hasExplicitTimeout: boolean;
	readonly settled: boolean;
	readonly promoted: boolean;
	promote(reason: PromotionReason): { ok: true; task: TaskSnapshot } | { ok: false; error: string };
}

export interface PromotableOperationsOptions {
	operations: BashOperations;
	manager: BackgroundTasks;
	clock: Clock;
	spoolRoot?: string;
	/** Command string shown in background panel/list (unprefixed user command). */
	displayCommand: string;
	description?: string;
	/** Explicit foreground timeout in seconds (if passed by caller). */
	explicitTimeout?: number;
	/** Called once the foreground process starts; returns cleanup callback called on exit/promotion. */
	onStart: (controller: ForegroundRunController) => () => void;
}

/**
 * Create single-use BashOperations that run a command via `options.operations` while decoupling
 * the child process lifecycle from the foreground tool call's AbortSignal so the process can
 * be promoted seamlessly into `BackgroundTasks` without killing it or losing output bytes.
 */
export function createPromotableBashOperations(options: PromotableOperationsOptions): BashOperations {
	return {
		exec: (command, cwd, execOptions) => {
			if (execOptions.signal?.aborted) {
				return Promise.reject(new Error("aborted"));
			}
			const jobController = new AbortController();
			const spool = new SpoolBuffer(options.spoolRoot);
			const startedAt = options.clock.now();
			let settled = false;
			let promoted = false;
			let timedOut = false;
			let backgroundSink: ((data: Buffer) => void) | undefined;
			let foregroundTimeoutHandle: unknown;
			let detachRegistration: (() => void) | undefined;

			const clearForegroundTimeout = () => {
				if (foregroundTimeoutHandle !== undefined) {
					options.clock.clearTimeout(foregroundTimeoutHandle);
					foregroundTimeoutHandle = undefined;
				}
			};

			const onParentAbort = () => {
				if (promoted || settled) return;
				jobController.abort(new Error("aborted"));
			};

			if (execOptions.signal) {
				execOptions.signal.addEventListener("abort", onParentAbort, { once: true });
			}

			const { promise: foregroundPromise, resolve: resolveForeground, reject: rejectForeground } =
				Promise.withResolvers<{ exitCode: number | null }>();

			// Start the real underlying command without passing execOptions.timeout so promotion can
			// disarm the foreground timeout without killing the process.
			const underlyingPromise = Promise.resolve().then(() =>
				options.operations.exec(command, cwd, {
					signal: jobController.signal,
					env: execOptions.env,
					onData: (data) => {
						if (promoted) {
							backgroundSink?.(data);
							return;
						}
						if (settled) return;
						spool.append(data);
						execOptions.onData(data);
					},
				}),
			);

			// Prevent unhandled rejection if promoted before underlyingPromise rejects/settles.
			underlyingPromise.catch(() => {});

			if (options.explicitTimeout !== undefined) {
				const timeoutSeconds = options.explicitTimeout;
				foregroundTimeoutHandle = options.clock.setTimeout(() => {
					foregroundTimeoutHandle = undefined;
					if (promoted || settled) return;
					timedOut = true;
					jobController.abort(new Error(`timeout:${timeoutSeconds}`));
				}, timeoutSeconds * 1000);
			}

			const cleanupForeground = () => {
				clearForegroundTimeout();
				if (execOptions.signal) execOptions.signal.removeEventListener("abort", onParentAbort);
				detachRegistration?.();
				detachRegistration = undefined;
			};

			const controller: ForegroundRunController = {
				startedAt,
				hasExplicitTimeout: options.explicitTimeout !== undefined,
				get settled() { return settled; },
				get promoted() { return promoted; },
				promote(reason) {
					if (settled || promoted) return { ok: false, error: "Command already finished or backgrounded" };
					if (!options.manager.canAccept()) return { ok: false, error: "Background task capacity reached" };
					const snippet = spool.preview();
					const adopted: AdoptedExecution = {
						command: options.displayCommand,
						description: options.description,
						cwd,
						startedAt,
						captureLost: spool.captureLost,
						drainInitialData: (sink) => spool.drain(sink),
						attachData: (sink) => { backgroundSink = sink; },
						abort: (abortReason) => {
							if (!jobController.signal.aborted) jobController.abort(new Error(abortReason));
						},
						completion: underlyingPromise,
					};
					let task: TaskSnapshot;
					try {
						task = options.manager.adopt(adopted);
					} catch (error) {
						return { ok: false, error: error instanceof Error ? error.message : String(error) };
					}
					promoted = true;
					cleanupForeground();
					rejectForeground(new PromotedToBackgroundError(task, reason, snippet));
					return { ok: true, task };
				},
			};

			detachRegistration = options.onStart(controller);

			underlyingPromise.then(
				(result) => {
					settled = true;
					if (promoted) return;
					cleanupForeground();
					spool.dispose();
					if (timedOut) {
						rejectForeground(new Error(`timeout:${options.explicitTimeout}`));
						return;
					}
					if (execOptions.signal?.aborted) {
						rejectForeground(new Error("aborted"));
						return;
					}
					resolveForeground(result);
				},
				(error) => {
					settled = true;
					if (promoted) return;
					cleanupForeground();
					spool.dispose();
					if (timedOut) {
						rejectForeground(new Error(`timeout:${options.explicitTimeout}`));
						return;
					}
					if (execOptions.signal?.aborted) {
						rejectForeground(new Error("aborted"));
						return;
					}
					rejectForeground(error);
				},
			);

			return foregroundPromise;
		},
	};
}
