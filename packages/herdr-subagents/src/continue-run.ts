import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { HerdrAutomation } from "./herdr.ts";
import { liveAgentName, promptLiveAgent } from "./live-agent.ts";
import { writeJsonAtomic } from "./state.ts";
import { cleanupRunTab } from "./tab-cleanup.ts";
import { RunPaneAllocator } from "./run-pane-allocator.ts";
import { aggregateTaskStatus, applyRunStatus } from "./run-status.ts";
import { applyReport, applyTaskRuntime, applyTaskStatus, isSettledRunStatus, readRunRecord, readTaskRecord, settleAttemptFailure } from "./records.ts";
import { acquireDirectoryLock, adoptRecord, queueLockPath, withRunStateLock, type DirectoryLock } from "./run-state.ts";
import { isAbortError } from "./errors.ts";

export interface ContinueQueuedRunOptions {
	cleanup?: boolean;
	onStalled?: (message: string) => void;
	onCleanupError?: (message: string) => void;
	onUpdate?: () => void | Promise<void>;
	signal?: AbortSignal;
}

export async function continueQueuedRun(runDirectory: string, herdr: HerdrAutomation, options: ContinueQueuedRunOptions = {}): Promise<void> {
	const runFile = join(runDirectory, "run.json");
	// A live batch keeps starting its own queued tasks even after one of its lanes blocks, so take the
	// queue over only when nothing else owns it. Otherwise a task could be started twice.
	const ownedElsewhere = `Run queue at ${runDirectory} is owned by its batch.`;
	let queueLock: DirectoryLock;
	try { queueLock = await acquireDirectoryLock(queueLockPath(runDirectory), { wait: false, signal: options.signal, contentionMessage: ownedElsewhere }); }
	catch (error) {
		if (error instanceof Error && error.message === ownedElsewhere) return;
		throw error;
	}
	try { await continueQueuedTasks(runDirectory, runFile, herdr, options); }
	finally { await queueLock.release(); }
}

async function continueQueuedTasks(runDirectory: string, runFile: string, herdr: HerdrAutomation, options: ContinueQueuedRunOptions): Promise<void> {
	const run = await readRunRecord(runFile);
	const taskDirectories = readdirSync(join(runDirectory, "tasks")).sort().map((entry) => join(runDirectory, "tasks", entry));
	const queuedDirectories: string[] = [];
	let blockedCount = 0;
	let existingFailure: { name: string } | undefined;
	for (const directory of taskDirectories) {
		const task = await readTaskRecord(join(directory, "task.json"));
		const status = task.status;
		if (status === "queued") queuedDirectories.push(directory);
		if (status === "blocked") blockedCount += 1;
		if (status === "failed" && !existingFailure) existingFailure = { name: String(task.name || task.agent || "Task") };
	}
	if (!queuedDirectories.length) return;
	const settleRun = async () => {
		const statuses = await Promise.all(taskDirectories.map(async (directory) => (await readTaskRecord(join(directory, "task.json"))).status));
		// Settling the run must not be cancellable, so the terminal status is never written under the signal.
		await withRunStateLock(runFile, undefined, (latest) => {
			applyRunStatus(latest, aggregateTaskStatus(statuses));
			adoptRecord(run, latest);
		});
		if (options.cleanup !== false && isSettledRunStatus(run.status) && run.tabId) {
			await cleanupRunTab({ herdr, tabId: run.tabId, runFile, runRecord: run, signal: options.signal, onError: options.onCleanupError });
		}
	};
	if (existingFailure) {
		for (const directory of queuedDirectories) {
			const taskFile = join(directory, "task.json");
			const task = await readTaskRecord(taskFile);
			if (task.status !== "queued") continue;
			applyTaskStatus(task, "cancelled", { error: `Not started because ${existingFailure.name} failed.` });
			await writeJsonAtomic(taskFile, task);
		}
		await options.onUpdate?.();
		await settleRun();
		return;
	}
	const availableSlots = Math.max(0, (Number(run.effectiveConcurrency) || 1) - blockedCount);
	if (availableSlots === 0) return;
	const concurrency = Math.min(availableSlots, queuedDirectories.length);
	const paneAllocator = new RunPaneAllocator({ herdr, run, runFile, signal: options.signal, validateExistingPane: true, onCleanupError: options.onCleanupError });
	let nextIndex = 0;
	let firstFailure: { name: string } | undefined;
	const stopAfterFailure = (name: string): { name: string } | undefined => {
		if (firstFailure) return undefined;
		firstFailure = { name };
		return firstFailure;
	};
	const cancelQueued = async (failedTask: { name: string }) => {
		for (let index = nextIndex; index < queuedDirectories.length; index += 1) {
			const directory = queuedDirectories[index];
			const taskFile = join(directory, "task.json");
			const task = await readTaskRecord(taskFile);
			if (task.status !== "queued") continue;
			applyTaskStatus(task, "cancelled", { error: `Not started because ${failedTask.name} failed.` });
			await writeJsonAtomic(taskFile, task);
		}
	};
	const runOne = async (directory: string): Promise<{ status: string; failFast?: { name: string } }> => {
		const taskFile = join(directory, "task.json");
		const task = await readTaskRecord(taskFile);
		let paneId = "";
		const reportFile = join(directory, "report.json");
		let failFast: { name: string } | undefined;
		const taskName = String(task.name || task.agent || "Task");
		try {
			paneId = await paneAllocator.allocate(directory);
			const agentName = liveAgentName(task.id, Number(task.attempt ?? 0) + 1);
			const paneLabel = `${String(task.order).padStart(2, "0")} · ${task.name ?? task.agent}`;
			await herdr.renamePane(paneId, paneLabel, options.signal);
			applyTaskStatus(task, "running");
			Object.assign(task, { tabId: run.tabId, paneId, paneLabel, agentName, attempt: Number(task.attempt ?? 0) + 1, startedAt: new Date().toISOString() });
			await writeJsonAtomic(taskFile, task);
			await options.onUpdate?.();
			const prompted = await promptLiveAgent({ herdr, task: { ...task, id: task.id, sessionFile: task.sessionFile }, paneId, prompt: task.prompt, systemPromptFile: join(directory, "system-prompt.md"), agentName, signal: options.signal, stalledWarningMs: run.stalledWarningSeconds ? Number(run.stalledWarningSeconds) * 1000 : undefined, onStalled: (stalled) => { if (stalled) options.onStalled?.(`${task.name ?? task.agent} appears stalled; it is still running.`); }, onAttemptPersisted: (id) => { task.currentAttemptId = id; }, onRuntimeUpdate: async (updated) => {
				applyTaskRuntime(task, updated.state, updated.diagnostic, updated.at);
				await writeJsonAtomic(taskFile, task);
				await options.onUpdate?.();
			} });
			if (applyReport(task, prompted.report) === "failed") failFast = stopAfterFailure(taskName);
		} catch (error) {
			const cancelled = isAbortError(error, options.signal);
			if (!cancelled) failFast = stopAfterFailure(taskName);
			await settleAttemptFailure(task, reportFile, {
				cancelled,
				error: error instanceof Error ? error.message : String(error),
				name: taskName,
			});
		}
		await writeJsonAtomic(taskFile, task);
		await options.onUpdate?.();
		return { status: task.status, ...(failFast ? { failFast } : {}) };
	};
	const worker = async () => {
		while (!options.signal?.aborted && !firstFailure) {
			const index = nextIndex++;
			if (index >= queuedDirectories.length) return;
			const directory = queuedDirectories[index];
			const result = await runOne(directory);
			if (result.failFast) {
				await cancelQueued(result.failFast);
				await options.onUpdate?.();
			}
			if (result.status === "blocked") return;
		}
	};
	await Promise.all(Array.from({ length: concurrency }, worker));
	if (options.signal?.aborted) {
		for (const directory of taskDirectories) {
			const taskFile = join(directory, "task.json");
			const task = await readTaskRecord(taskFile);
			if (task.status !== "queued") continue;
			applyTaskStatus(task, "cancelled", { error: "Parent Pi session closed." });
			await writeJsonAtomic(taskFile, task);
		}
	}
	await settleRun();
}
