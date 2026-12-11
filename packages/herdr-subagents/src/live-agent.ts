import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HerdrAutomation } from "./herdr.ts";
import { parseReport, type PersistedReport, type TaskRuntimeState } from "./records.ts";
import { attemptReportPath, attemptStatePath, createAttemptId, parseAttemptState } from "./attempts.ts";
import { writeJsonAtomic } from "./state.ts";
import type { ResolvedParentLoadout } from "./parent-resources.ts";
import { BUILTIN_TOOLS } from "./personas.ts";

export interface LiveTaskRecord {
	id: string;
	name?: string;
	agent?: string;
	sessionFile: string;
	model?: string;
	thinking?: string;
	tools?: string[];
	skills?: string[];
	extensions?: string[];
	promptTemplates?: string[];
	themes?: string[];
	loadout?: ResolvedParentLoadout;
	projectTrusted?: boolean;
	currentAttemptId?: string;
}

export const PARENT_PANE_ENV = "PI_HERDR_SUBAGENTS_PARENT_PANE_ID";

export function childEnvironment(taskDirectory: string, environment: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const parentPaneId = environment.HERDR_PANE_ID?.trim();
	return {
		PI_HERDR_SUBAGENTS_CHILD: "1",
		PI_HERDR_SUBAGENTS_TASK_DIR: taskDirectory,
		...(parentPaneId ? { [PARENT_PANE_ENV]: parentPaneId } : {}),
	};
}

export function childPiArgs(task: LiveTaskRecord, systemPromptFile: string): string[] {
	const args = [
		task.projectTrusted === false ? "--no-approve" : "--approve",
		"--session", task.sessionFile,
		"--name", `Subagent: ${task.name ?? task.agent ?? "worker"}`,
		"--no-extensions",
		"--extension", fileURLToPath(new URL("../extensions/subagent-report.ts", import.meta.url)),
		"--no-skills", "--no-prompt-templates", "--no-themes", "--no-mcp",
		"--append-system-prompt", systemPromptFile,
	];
	const selectedTools = new Set(task.tools ?? []);
	if (selectedTools.has("codemode")) args.push("--extension", "builtin:codemode");
	for (const extension of new Set(task.extensions ?? [])) args.push("--extension", extension);
	for (const skill of new Set(task.skills ?? [])) args.push("--skill", skill);
	for (const promptTemplate of new Set(task.promptTemplates ?? [])) args.push("--prompt-template", promptTemplate);
	for (const theme of new Set(task.themes ?? [])) args.push("--theme", theme);
	if (task.model) args.push("--model", task.model);
	if (task.thinking) args.push("--thinking", task.thinking);
	args.push("--no-builtin-tools");
	if (selectedTools.size > 0) args.push("--tools", [...selectedTools].map((tool) => `+${tool}`).join(","));
	const excludedTools = [...BUILTIN_TOOLS].filter((tool) => !selectedTools.has(tool));
	if (excludedTools.length > 0) args.push("--exclude-tools", excludedTools.join(","));
	return args;
}

export function liveAgentName(taskId: string, _attempt = 1): string {
	return `herdr-subagent-${taskId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12)}`;
}

export function startupErrorFromPaneOutput(output: string): string | undefined {
	const lines = output
		.replaceAll(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const specific = lines.findLast((line) =>
		/model\b.*\bnot found\b/i.test(line) ||
		/\bprovider\b.*\b(?:not found|unavailable|unknown)\b/i.test(line) ||
		/\b(?:unknown|invalid)\b.*\b(?:model|provider)\b/i.test(line)
	);
	if (specific) return specific;
	return lines.findLast((line) =>
		/^(?:error|fatal)(?::|\b)/i.test(line) ||
		/\bfailed to (?:load|start|initialize|resolve)\b/i.test(line) ||
		/\bcannot (?:load|find|resolve)\b/i.test(line)
	);
}

interface ChildStartupObservation {
	diagnostic?: string;
	readError?: unknown;
}

async function childStartupObservation(herdr: HerdrAutomation, paneId: string, signal?: AbortSignal): Promise<ChildStartupObservation> {
	if (!herdr.readPane) return {};
	try {
		return { diagnostic: startupErrorFromPaneOutput(await herdr.readPane(paneId, signal)) };
	} catch (readError) {
		return { readError };
	}
}

function startupFailure(error: unknown, observation: ChildStartupObservation): Error {
	if (observation.diagnostic) return new Error(observation.diagnostic, { cause: error });
	if (observation.readError) {
		const original = error instanceof Error ? error.message : String(error);
		const readError = observation.readError instanceof Error ? observation.readError.message : String(observation.readError);
		return new Error(`${original} (could not read the child pane for a startup diagnostic: ${readError})`, {
			cause: new AggregateError([error, observation.readError], original),
		});
	}
	return error instanceof Error ? error : new Error(String(error));
}

async function pause(signal?: AbortSignal): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		const onAbort = () => { clearTimeout(timer); reject(signal?.reason ?? new Error("Subagent wait aborted.")); };
		const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, 250);
		if (signal?.aborted) onAbort();
		else signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export async function promptLiveAgent(options: {
	herdr: HerdrAutomation;
	task: LiveTaskRecord;
	paneId: string;
	prompt: string;
	systemPromptFile: string;
	agentName?: string;
	attempt?: number;
	signal?: AbortSignal;
	start?: boolean;
	stalledWarningMs?: number;
	/** Called with true when the child shows no activity for stalledWarningMs, and with false when activity resumes. */
	onStalled?: (stalled: boolean) => void;
	onRuntimeUpdate?: (update: { state: TaskRuntimeState; diagnostic?: string; at: string }) => void | Promise<void>;
	onAttemptPersisted?: (attemptId: string) => void;
	attemptId?: string;
}): Promise<{ report: PersistedReport; agentName: string; attemptId: string }> {
	const taskDirectory = dirname(options.task.sessionFile);
	const reportFile = join(taskDirectory, "report.json");
	const taskFile = join(taskDirectory, "task.json");
	const attemptId = options.attemptId ?? createAttemptId();
	const attemptReportFile = attemptReportPath(taskDirectory, attemptId);
	await Promise.all([
		mkdir(dirname(attemptReportFile), { recursive: true, mode: 0o700 }),
		mkdir(dirname(attemptStatePath(taskDirectory, attemptId)), { recursive: true, mode: 0o700 }),
	]);
	const durableTask = JSON.parse(await readFile(taskFile, "utf8")) as Record<string, unknown>;
	durableTask.currentAttemptId = attemptId;
	await writeJsonAtomic(taskFile, durableTask);
	options.onAttemptPersisted?.(attemptId);
	const agentName = options.agentName ?? liveAgentName(options.task.id);
	if (options.start !== false) {
		try {
			await options.herdr.startAgent({
				name: agentName, kind: "pi", paneId: options.paneId,
				args: childPiArgs(options.task, options.systemPromptFile), signal: options.signal,
			});
		} catch (error) {
			throw startupFailure(error, await childStartupObservation(options.herdr, options.paneId, options.signal));
		}
	}
	// Delivery is attempted exactly once; a retry could submit the text twice.
	// A delivery error alone does not prove failure: the child may have accepted
	// the prompt. Only the child's attempt state file proves acceptance.
	const attemptStateFile = attemptStatePath(taskDirectory, attemptId);
	const promptController = new AbortController();
	const promptSignal = options.signal ? AbortSignal.any([options.signal, promptController.signal]) : promptController.signal;
	let deliveryError: unknown;
	const deliveryFailed = Promise.withResolvers<void>();
	const prompt = options.herdr.promptAgent({ target: agentName, prompt: options.prompt, signal: promptSignal })
		.then(() => undefined, (error: unknown) => {
			if (promptSignal.aborted) return;
			deliveryError = error;
			deliveryFailed.resolve();
		});
	let stalledTimer: ReturnType<typeof setTimeout> | undefined;
	let stalled = false;
	let waitingInteraction = false;
	const clearStalledTimer = () => { if (stalledTimer) clearTimeout(stalledTimer); stalledTimer = undefined; };
	const armStalledTimer = () => {
		clearStalledTimer();
		if (stalled) { stalled = false; options.onStalled?.(false); }
		if (options.stalledWarningMs) stalledTimer = setTimeout(() => { stalled = true; options.onStalled?.(true); }, options.stalledWarningMs);
	};
	// A working child appends to its session file after each message and tool result,
	// while its attempt state stays "working"; growth counts as activity.
	let sessionSize = -1;
	const observeSessionActivity = async () => {
		const size = await stat(options.task.sessionFile).then((entry) => entry.size, () => -1);
		if (size === sessionSize) return;
		sessionSize = size;
		if (!waitingInteraction) armStalledTimer();
	};
	let lastRuntimeKey: string | undefined;
	const updateRuntime = async () => {
		if (!existsSync(attemptStateFile)) return;
		const state = parseAttemptState(JSON.parse(await readFile(attemptStateFile, "utf8")), "child attempt state");
		if (state.attemptId !== attemptId) throw new Error(`Child attempt state belongs to '${state.attemptId}', expected '${attemptId}'.`);
		if (state.state === "settled") return;
		const runtimeState: TaskRuntimeState = state.state;
		const key = `${runtimeState}\0${state.diagnostic ?? ""}\0${state.at}`;
		if (key === lastRuntimeKey) return;
		lastRuntimeKey = key;
		waitingInteraction = runtimeState === "waiting_interaction";
		if (waitingInteraction) clearStalledTimer();
		else armStalledTimer();
		await options.onRuntimeUpdate?.({ state: runtimeState, diagnostic: state.diagnostic, at: state.at });
	};
	armStalledTimer();
	try {
		while (true) {
			if (existsSync(attemptReportFile)) break;
			if (options.signal?.aborted) {
				if (existsSync(attemptReportFile)) break;
				throw options.signal.reason ?? new Error("Subagent attempt aborted.");
			}
			await updateRuntime();
			await observeSessionActivity();
			if (deliveryError !== undefined && !existsSync(attemptStateFile)) {
				const observation = await childStartupObservation(options.herdr, options.paneId, options.signal);
				if (observation.diagnostic || observation.readError) throw startupFailure(deliveryError, observation);
				const detail = deliveryError instanceof Error ? deliveryError.message : String(deliveryError);
				throw new Error(`Child Pi did not accept the prompt: ${detail}`);
			}
			let alive = true;
			try { alive = await options.herdr.isTaskRunning(options.paneId, options.signal); }
			catch { /* an observation failure is not a child failure */ }
			if (!alive) {
				// The child publishes by atomic rename before it exits. Reconcile disk once;
				// there is no timing-based drain and no semantic use of idle/done.
				if (existsSync(attemptReportFile)) break;
				const observation = await childStartupObservation(options.herdr, options.paneId, options.signal);
				if (observation.diagnostic || observation.readError) throw startupFailure(new Error("Child Pi exited without submitting a subagent_report."), observation);
				throw new Error("Child Pi exited without submitting a subagent_report.");
			}
			const observed = options.herdr.waitForAgentChange
				? options.herdr.waitForAgentChange(agentName, options.signal).catch(() => undefined)
				: pause(options.signal);
			// A delivery failure must also wake the loop. After the child accepted the
			// prompt, the failure no longer matters, so do not spin on a settled promise.
			await (existsSync(attemptStateFile) ? observed : Promise.race([observed, deliveryFailed.promise]));
		}
	} finally {
		clearStalledTimer();
		promptController.abort(new Error("Task lifecycle settled; stop waiting for prompt acknowledgement."));
	}
	await prompt;
	let value: unknown;
	try { value = JSON.parse(await readFile(attemptReportFile, "utf8")); }
	catch {
		await rename(attemptReportFile, `${reportFile}.invalid-${Date.now()}`).catch(() => undefined);
		throw new Error("Child Pi submitted an invalid subagent_report.");
	}
	try {
		const report = parseReport(value, "child subagent_report");
		if (report.attemptId !== attemptId) throw new Error(`Report belongs to attempt '${report.attemptId ?? "unknown"}', expected '${attemptId}'.`);
		await writeJsonAtomic(reportFile, report);
		return { report, agentName, attemptId };
	} catch (error) {
		await rename(attemptReportFile, `${reportFile}.invalid-${Date.now()}`).catch(() => undefined);
		throw new Error(`Child Pi submitted an invalid subagent_report: ${error instanceof Error ? error.message : String(error)}`);
	}
}
