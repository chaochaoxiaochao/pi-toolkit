import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import {
	SessionJobRuntime,
	type CompletionEntry,
	type JobHandle,
	type JobRunContext,
	type JobRunResult,
} from "@maxiaochao/pi-toolkit-core/session-jobs";
import { TaskLog, type LogWrite, type OutputView } from "./output.ts";

export interface Clock {
	now(): number;
	setTimeout(callback: () => void, delay: number): unknown;
	clearTimeout(handle: unknown): void;
}
export const systemClock: Clock = {
	now: () => Date.now(),
	setTimeout: (callback, delay) => setTimeout(callback, delay),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
export type TaskStatus = "running" | "succeeded" | "failed" | "cancelled" | "timed_out" | "output_limit";
export interface TaskSnapshot {
	id: string;
	status: TaskStatus;
	description: string;
	cwd: string;
	started_at: number;
	ended_at?: number;
	timeout: number;
	elapsed_seconds: number;
	log_path: string;
	bytes: number;
	capture_complete: boolean;
	exit_code?: number;
	reason?: string;
}
export const MAX_RUNNING_TASKS = 4;

const DEFAULT_TIMEOUT_CAP = 7200;

export function readTimeoutCap(agentDir: string): number {
	try {
		const settings = JSON.parse(readFileSync(join(agentDir, "background-tasks.json"), "utf8"));
		const seconds = settings?.maxTimeout;
		// Node schedules delays larger than a signed 32-bit millisecond value after just 1 ms.
		if (Number.isInteger(seconds) && seconds >= DEFAULT_TIMEOUT_CAP && seconds <= Math.floor(0x7fffffff / 1000)) {
			return seconds;
		}
	} catch {
		// Missing or malformed optional settings should not disable the Bash tool.
	}
	return DEFAULT_TIMEOUT_CAP;
}

export const MAX_BACKGROUND_TIMEOUT_SECONDS = readTimeoutCap(getAgentDir());

function validateTimeout(timeout: number): number {
	if (!Number.isInteger(timeout) || timeout < 1 || timeout > MAX_BACKGROUND_TIMEOUT_SECONDS) {
		throw new Error(`timeout must be an integer from 1 to ${MAX_BACKGROUND_TIMEOUT_SECONDS} seconds (default 1800)`);
	}
	return timeout;
}
export interface AdoptedExecution {
	command: string;
	description?: string;
	cwd: string;
	startedAt: number;
	timeout?: number;
	captureLost?: boolean;
	drainInitialData: (sink: (data: Buffer) => void) => void;
	attachData: (sink: (data: Buffer) => void) => void;
	abort: (reason: string) => void;
	completion: Promise<{ exitCode: number | null }>;
}
export interface StartParams {
	command: string;
	description?: string;
	cwd?: string;
	timeout?: number;
}
interface Task {
	command: string;
	data: TaskSnapshot;
	log: TaskLog;
	timer?: unknown;
	done: Promise<void>;
	stop?: Exclude<TaskStatus, "running" | "succeeded">;
	captureLost: boolean;
	lastOutputAt: number;
}
export interface TaskList {
	tasks: TaskSnapshot[];
	running: number;
	total: number;
	omitted: number;
}

export function summary(text: string, max = 200): string {
	return Array.from(stripVTControlCharacters(text).replace(/[\x00-\x1f\x7f\uFFF9-\uFFFB]/g, " ").trim()).slice(0, max).join("");
}
export function errorText(error: unknown): string {
	return summary(error instanceof Error ? error.message : String(error), 500);
}

/** Session-owned jobs; tool calls only transfer control, never own the job signal. */
export class BackgroundTasks {
	private readonly operations: BashOperations;
	readonly clock: Clock;
	private readonly onComplete: (task: TaskSnapshot) => void;
	private readonly onChange: () => void;
	private readonly logRoot: string;
	private readonly logWrite?: LogWrite;
	private readonly taskBytes: number;
	private readonly sessionBytes: number;
	private readonly tasks = new Map<string, Task>();
	private readonly runtime: SessionJobRuntime;
	private readonly ownsRuntime: boolean;
	private readonly completion?: (task: TaskSnapshot) => CompletionEntry | undefined;
	private directory?: string;
	private bytes = 0;
	private closed = false;
	private shutdownPromise?: Promise<void>;

	constructor(options: {
		operations: BashOperations;
		clock?: Clock;
		onComplete?: (task: TaskSnapshot) => void;
		onChange?: () => void;
		logRoot?: string;
		logWrite?: LogWrite;
		limits?: { taskBytes: number; sessionBytes: number };
		runtime?: SessionJobRuntime;
		completion?: (task: TaskSnapshot) => CompletionEntry | undefined;
	}) {
		this.operations = options.operations;
		this.clock = options.clock ?? systemClock;
		this.onComplete = options.onComplete ?? (() => {});
		this.onChange = options.onChange ?? (() => {});
		this.logRoot = options.logRoot ?? tmpdir();
		this.logWrite = options.logWrite;
		this.taskBytes = options.limits?.taskBytes ?? 32 * 1024 * 1024;
		this.sessionBytes = options.limits?.sessionBytes ?? 256 * 1024 * 1024;
		this.runtime = options.runtime ?? new SessionJobRuntime({ ownerId: `background-tasks:${randomUUID()}`, clock: this.clock });
		this.ownsRuntime = options.runtime === undefined;
		this.completion = options.completion;
		if (this.taskBytes <= 0 || this.sessionBytes <= 0) throw new Error("Log limits must be positive");
	}

	start(params: StartParams, sessionCwd: string): TaskSnapshot {
		if (this.closed) throw new Error("Background tasks session is closed");
		if (typeof params.command !== "string" || !params.command.trim()) throw new Error("start requires a non-empty command");
		const timeout = validateTimeout(params.timeout === undefined ? 1800 : params.timeout);
		if (params.description !== undefined && typeof params.description !== "string") throw new Error("description must be a string");
		if (params.cwd !== undefined && (typeof params.cwd !== "string" || !params.cwd.trim())) throw new Error("cwd must be a non-empty directory path");
		const cwd = resolve(sessionCwd, params.cwd ?? ".");
		try {
			if (!statSync(cwd).isDirectory()) throw new Error("not a directory");
		} catch (error) { throw new Error(`Invalid working directory: ${errorText(error)}`); }
		if (this.running() >= MAX_RUNNING_TASKS) throw new Error(`At most ${MAX_RUNNING_TASKS} background tasks may be running; cancel one or wait for completion`);
		if (this.bytes >= this.sessionBytes) throw new Error("Session log budget exhausted; start a new session to reset it");
		return this.acceptTask({
			command: params.command,
			description: params.description,
			cwd,
			startedAt: this.clock.now(),
			timeout,
			execute: (task, context) => this.run(task, params.command, context),
		});
	}

	/** Whether a new background task can be accepted right now without throwing on slot/budget limits. */
	canAccept(): boolean {
		return !this.closed && this.running() < MAX_RUNNING_TASKS && this.bytes < this.sessionBytes;
	}

	/**
	 * Adopt an already-running foreground shell process seamlessly without killing it or losing output.
	 * Initial buffered bytes are drained synchronously and live output is attached before returning.
	 */
	adopt(execution: AdoptedExecution): TaskSnapshot {
		if (this.closed) throw new Error("Background tasks session is closed");
		if (typeof execution.command !== "string" || !execution.command.trim()) throw new Error("adopt requires a non-empty command");
		const elapsedSeconds = Math.max(0, Math.ceil((this.clock.now() - execution.startedAt) / 1000));
		const defaultTimeout = Math.min(MAX_BACKGROUND_TIMEOUT_SECONDS, Math.max(1800, elapsedSeconds + 600));
		const timeout = validateTimeout(execution.timeout === undefined ? defaultTimeout : execution.timeout);
		if (execution.description !== undefined && typeof execution.description !== "string") throw new Error("description must be a string");
		if (this.running() >= MAX_RUNNING_TASKS) throw new Error(`At most ${MAX_RUNNING_TASKS} background tasks may be running; cancel one or wait for completion`);
		if (this.bytes >= this.sessionBytes) throw new Error("Session log budget exhausted; start a new session to reset it");
		return this.acceptTask({
			command: execution.command,
			description: execution.description,
			cwd: execution.cwd,
			startedAt: execution.startedAt,
			timeout,
			captureLost: execution.captureLost,
			onAccepted: (task) => {
				execution.drainInitialData((data) => this.append(task, data));
				execution.attachData((data) => this.append(task, data));
			},
			execute: (task, context) => this.runAdopted(task, execution, context),
		});
	}

	private acceptTask(options: {
		command: string;
		description?: string;
		cwd: string;
		startedAt: number;
		timeout: number;
		captureLost?: boolean;
		onAccepted?: (task: Task) => void;
		execute: (task: Task, context: JobRunContext<unknown>) => Promise<JobRunResult<TaskSnapshot>>;
	}): TaskSnapshot {
		this.directory ??= mkdtempSync(join(this.logRoot, "pi-background-tasks-"));
		let id: string;
		do { id = `bg-${randomUUID().replace(/-/g, "").slice(0, 12)}`; } while (this.tasks.has(id));
		const log = new TaskLog(join(this.directory, `${id}.log`), this.logWrite);
		const now = this.clock.now();
		const task: Task = {
			command: options.command,
			data: {
				id, status: "running", description: summary(options.description || options.command.split("\n", 1)[0]), cwd: options.cwd,
				started_at: options.startedAt, timeout: options.timeout, elapsed_seconds: Math.max(0, (now - options.startedAt) / 1000), log_path: log.path,
				bytes: 0, capture_complete: false,
			},
			log, done: Promise.resolve(), captureLost: Boolean(options.captureLost), lastOutputAt: now,
		};
		// This path is synchronous: reserve the slot before any execution can await.
		this.tasks.set(id, task);
		const remainingMs = Math.max(1, options.startedAt + options.timeout * 1000 - now);
		task.timer = this.clock.setTimeout(() => this.stop(task, "timed_out", `Runtime limit of ${options.timeout} seconds reached`), remainingMs);
		let handle: JobHandle<TaskSnapshot>;
		try {
			handle = this.runtime.start<TaskSnapshot>({
				id,
				kind: "shell",
				label: task.data.description || "shell task",
				run: (context) => options.execute(task, context),
				completion: (job) => {
					if (this.closed) return undefined;
					if (!job.result) throw new Error(`Shell job '${job.id}' settled without a result`);
					return this.completion?.(job.result);
				},
			});
		} catch (error) {
			this.tasks.delete(id);
			if (task.timer !== undefined) this.clock.clearTimeout(task.timer);
			task.timer = undefined;
			let closeError: unknown;
			try { task.log.finish(); }
			catch (caught) { closeError = caught; }
			rmSync(task.log.path, { force: true });
			if (closeError) throw new AggregateError([error, closeError], "Cannot roll back failed background task start");
			throw error;
		}
		task.done = handle.settled.then(() => undefined);
		options.onAccepted?.(task);
		const accepted = this.snapshot(task);
		this.changed();
		return accepted;
	}

	has(id: string): boolean { return this.tasks.has(id); }

	get(id: string): TaskSnapshot { return this.snapshot(this.find(id)); }

	/** Original command for the local UI; not repeated in tool/notification metadata. */
	command(id: string): string { return this.find(id).command; }

	list(): TaskList {
		const all = [...this.tasks.values()];
		const active = all.filter((task) => task.data.status === "running");
		const ended = all.filter((task) => task.data.status !== "running").reverse().slice(0, 20);
		return { tasks: [...active, ...ended].map((task) => this.snapshot(task)), running: active.length, total: all.length, omitted: all.length - active.length - ended.length };
	}

	output(id: string): TaskSnapshot & OutputView {
		return this.readLog(this.find(id), (task) => task.log.read());
	}

	/** Model-facing read: a running task repeats nothing already returned, a finished one returns its tail. */
	outputForModel(id: string): TaskSnapshot & OutputView {
		return this.readLog(this.find(id), (task) => {
			if (task.data.status !== "running") return task.log.read();
			const view = task.log.readNew();
			if (view) return view;
			const quiet = Math.floor((this.clock.now() - task.lastOutputAt) / 1000);
			return { text: `No new output since your last check; the task has been quiet for ${quiet}s.`, output: "", truncated: false };
		});
	}

	/** Resolves once the task has ended and its completion is queued for delivery. */
	async settled(id: string): Promise<void> { await this.find(id).done; }

	private readLog(task: Task, read: (task: Task) => OutputView): TaskSnapshot & OutputView {
		try { return { ...this.snapshot(task), ...read(task) }; }
		catch (error) {
			this.captureFailure(task, `Cannot read task log: ${errorText(error)}`);
			throw new Error(`Cannot read task log: ${errorText(error)}`);
		}
	}

	async cancel(id: string): Promise<TaskSnapshot> {
		const task = this.find(id);
		this.stop(task, "cancelled", "Cancelled by request");
		await task.done;
		return this.snapshot(task);
	}

	shutdown(): Promise<void> {
		if (this.shutdownPromise) return this.shutdownPromise;
		this.closed = true;
		for (const task of this.tasks.values()) this.stop(task, "cancelled", "Session closed");
		this.shutdownPromise = Promise.all([...this.tasks.values()].map((task) => task.done)).then(() => {
			if (this.directory) rmSync(this.directory, { recursive: true, force: true });
		}).then(async () => {
			if (this.ownsRuntime) await this.runtime.shutdown();
		});
		return this.shutdownPromise;
	}

	private async run(task: Task, command: string, context: JobRunContext<unknown>): Promise<JobRunResult<TaskSnapshot>> {
		return this.settleTask(task, context, () => this.operations.exec(command, task.data.cwd, {
			signal: context.signal,
			onData: (data) => this.append(task, data),
		}));
	}

	private async runAdopted(task: Task, execution: AdoptedExecution, context: JobRunContext<unknown>): Promise<JobRunResult<TaskSnapshot>> {
		const onAbort = () => execution.abort(errorText(context.signal.reason ?? "Cancelled"));
		if (context.signal.aborted) onAbort();
		else context.signal.addEventListener("abort", onAbort, { once: true });
		try {
			return await this.settleTask(task, context, () => execution.completion);
		} finally {
			context.signal.removeEventListener("abort", onAbort);
		}
	}

	private async settleTask(task: Task, context: JobRunContext<unknown>, runExec: () => Promise<{ exitCode: number | null }>): Promise<JobRunResult<TaskSnapshot>> {
		try {
			const { exitCode } = await runExec();
			if (exitCode !== null) task.data.exit_code = exitCode;
			if (!task.stop && exitCode !== 0) this.markStopped(task, "failed", `Command exited with ${exitCode === null ? "no exit code" : `code ${exitCode}`}`);
		} catch (error) {
			if (!task.stop && context.signal.aborted) this.markStopped(task, "cancelled", errorText(context.signal.reason ?? error));
			else if (!task.stop) this.markStopped(task, "failed", errorText(error));
		} finally {
			if (task.timer !== undefined) this.clock.clearTimeout(task.timer);
			task.timer = undefined;
			try { task.log.finish(); }
			catch (error) {
				this.captureFailure(task, `Cannot close task log: ${errorText(error)}`);
			}
			task.data.status = task.stop ?? "succeeded";
			task.data.ended_at = this.clock.now();
			task.data.capture_complete = !task.captureLost;
			this.changed();
			if (!this.closed) {
				try { this.onComplete(this.snapshot(task)); }
				catch (error) { console.error(`Background completion notification failed: ${errorText(error)}`); }
			}
		}
		const status = task.data.status === "succeeded" ? "completed"
			: task.data.status === "cancelled" ? "cancelled"
			: "failed";
		return {
			status,
			result: this.snapshot(task),
			...(task.data.reason ? { error: task.data.reason } : {}),
			authoritative: true,
		};
	}

	private append(task: Task, data: Buffer): void {
		if (task.captureLost || task.data.status !== "running" || data.length === 0) return;
		const remaining = Math.max(0, Math.min(this.taskBytes - task.log.bytes, this.sessionBytes - this.bytes));
		const before = task.log.bytes;
		task.lastOutputAt = this.clock.now();
		try { if (remaining > 0) task.log.append(data.subarray(0, remaining)); }
		catch (error) {
			this.captureFailure(task, `Cannot write task log: ${errorText(error)}`);
		} finally { this.bytes += task.log.bytes - before; }
		if (data.length >= remaining) {
			task.captureLost = true;
			this.stop(task, "output_limit", `Log output limit reached (task ${this.taskBytes} bytes; session ${this.sessionBytes} bytes)`);
		}
	}

	private captureFailure(task: Task, reason: string): void {
		task.captureLost = true;
		if (task.stop || task.data.status !== "running") {
			task.data.reason = summary(`${task.data.reason ? `${task.data.reason}; ` : ""}${reason}`, 500);
		}
		this.stop(task, "failed", reason);
	}

	private stop(task: Task, status: NonNullable<Task["stop"]>, reason: string): void {
		if (task.data.status !== "running" || task.stop) return;
		this.markStopped(task, status, reason);
		void this.runtime.cancel(task.data.id, reason);
	}

	private markStopped(task: Task, status: NonNullable<Task["stop"]>, reason: string): void {
		task.stop = status;
		task.data.reason = summary(reason, 500);
	}

	private running(): number { return [...this.tasks.values()].filter((task) => task.data.status === "running").length; }
	private find(id: string): Task {
		const task = this.tasks.get(id);
		if (!task) throw new Error("Unknown background task ID in this session");
		return task;
	}
	private snapshot(task: Task): TaskSnapshot {
		return { ...task.data, capture_complete: task.data.capture_complete && !task.captureLost, bytes: task.log.bytes, elapsed_seconds: Math.max(0, ((task.data.ended_at ?? this.clock.now()) - task.data.started_at) / 1000) };
	}
	private changed(): void {
		if (this.closed) return;
		try { this.onChange(); }
		catch (error) { console.error(`Background task display failed: ${errorText(error)}`); }
	}
}
