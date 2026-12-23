import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { HerdrAutomation } from "./herdr.ts";
import type { OwnerIdentity } from "./ownership.ts";
import { applyRunStatus } from "./run-status.ts";
import { applyTaskStatus, isActiveStatus, readRunRecord, readTaskEntries, type RunRecord } from "./records.ts";
import { cleanupRunTab } from "./tab-cleanup.ts";
import { writeJsonAtomic } from "./state.ts";
import { withRunStateLock } from "./run-state.ts";

export interface CancellationResult { cancelledRuns: number; cleanupErrors: string[]; }

async function closeRunTab(run: RunRecord, runFile: string, herdr: HerdrAutomation, cleanupErrors: string[]): Promise<void> {
	const tabId = run.tabId;
	if (!tabId) return;
	const forceClose = new AbortController();
	forceClose.abort(new Error("Owning parent Pi session is no longer active."));
	const errorsBeforeCleanup = cleanupErrors.length;
	try {
		await cleanupRunTab({
			herdr, tabId, runFile, runRecord: run, signal: forceClose.signal,
			onError: (message) => cleanupErrors.push(message), errorPrefix: `Could not close Subagent tab ${tabId}`,
		});
	} catch (error) {
		if (cleanupErrors.length === errorsBeforeCleanup) cleanupErrors.push(`Could not close Subagent tab ${tabId}: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export interface CancelActiveRunsOptions { reason?: string; owner?: OwnerIdentity; runId?: string; }

export async function cancelActiveSubagentRuns(cwd: string, herdr: HerdrAutomation, options: CancelActiveRunsOptions = {}): Promise<CancellationResult> {
	const reason = options.reason ?? "Parent Pi session closed.";
	const result: CancellationResult = { cancelledRuns: 0, cleanupErrors: [] };
	const runsDirectory = join(cwd, ".pi", "herdr-subagents", "runs");
	if (!existsSync(runsDirectory)) return result;
	for (const runEntry of readdirSync(runsDirectory)) {
		const runDirectory = join(runsDirectory, runEntry);
		const runFile = join(runDirectory, "run.json");
		let snapshot: RunRecord;
		try { snapshot = await readRunRecord(runFile); } catch (error) { result.cleanupErrors.push(`Could not inspect Subagent run ${runFile}: ${error instanceof Error ? error.message : String(error)}`); continue; }
		if (options.runId && snapshot.id !== options.runId) continue;
		let affected = false;
		let latest = snapshot;
		try {
			latest = await withRunStateLock(runFile, undefined, async (run) => {
				const entries = await readTaskEntries(runDirectory);
				const ownerMatches = !options.owner?.sessionId || run.ownerSessionId === options.owner.sessionId;
				if (!ownerMatches || !isActiveStatus(run.status)) return run;
				for (const { directory, task } of entries) {
					if (!isActiveStatus(task.status)) continue;
					applyTaskStatus(task, "cancelled", { error: reason });
					await writeJsonAtomic(join(directory, "task.json"), task);
				}
				applyRunStatus(run, "cancelled", { error: reason });
				affected = true;
				return run;
			});
		} catch (error) { result.cleanupErrors.push(`Could not cancel Subagent run ${snapshot.id}: ${error instanceof Error ? error.message : String(error)}`); continue; }
		if (!affected) continue;
		if (latest.status === "cancelled") await closeRunTab(latest, runFile, herdr, result.cleanupErrors);
		result.cancelledRuns += 1;
	}
	return result;
}
