import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as piAi from "@earendil-works/pi-ai";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import type { AgentToolResult, ExtensionAPI, ExtensionCommandContext, Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import { Container, Editor, Text } from "@earendil-works/pi-tui";
import { bindSessionJobRuntime, cacheRefreshFromPi, type CompletionEntry, type JobHandle, type JobSnapshot, type JobStatus, type SessionJobRuntime } from "@maxiaochao/pi-toolkit-core/session-jobs";
import { loadSubagentConfiguration, type ConfigurationPaths } from "../src/config.ts";
import { CliHerdrAutomation, type HerdrAutomation } from "../src/herdr.ts";
import { activeRunText } from "../src/monitor.ts";
import { historyPageText, listSubagentHistoryPage } from "../src/history-page.ts";
import { cancelActiveSubagentRuns } from "../src/reconcile.ts";
import { isSettledRunStatus } from "../src/records.ts";
import { executeHerdrSubagents, executeHerdrSubagentsControl, type HerdrSubagentsBatchDetails, type HerdrSubagentsControlToolParams, type HerdrSubagentsRunParams, type HerdrSubagentsToolDependencies } from "../src/tool.ts";
import { HerdrSubagentsControlParams, HerdrSubagentsParams } from "../src/parameters.ts";
import { HERDR_ACTIONS, validateRunParams } from "../src/validation.ts";
import { FleetController, type FleetWidgetRuntime } from "../src/fleet-controller.ts";

const packageAgentsDir = fileURLToPath(new URL("../agents/", import.meta.url));

function liveSkillReferences(pi: ExtensionAPI): Array<{ name: string; path: string }> {
	const skills: Array<{ name: string; path: string }> = [];
	for (const command of pi.getCommands()) {
		if (command.source !== "skill" || !command.name.startsWith("skill:")) continue;
		const path = command.sourceInfo.path;
		if (typeof path === "string" && path.trim()) skills.push({ name: command.name.slice("skill:".length), path });
	}
	return skills;
}

function childDefaultExtensions(pi: ExtensionAPI): string[] {
	const paths = new Set<string>();
	pi.events.emit("provider-instructions:extension-request", {
		add: (path: unknown) => {
			if (typeof path === "string" && path.trim()) paths.add(path.trim());
		},
	});
	return [...paths];
}

function statusVisual(status: string): { color: "success" | "warning" | "error" | "accent"; glyph: string } {
	if (status === "completed") return { color: "success", glyph: "✓" };
	if (status === "blocked") return { color: "warning", glyph: "?" };
	if (status === "cancelled" || status === "partial") return { color: "warning", glyph: "−" };
	if (status === "starting" || status === "queued" || status === "running") return { color: "accent", glyph: "·" };
	return { color: "error", glyph: "✗" };
}

function renderToolCall(args: HerdrSubagentsRunParams, theme: Theme): Text {
	return new Text(`${theme.fg("toolTitle", theme.bold("herdr_subagents"))} ${theme.fg("accent", `${args.tasks.length} task${args.tasks.length === 1 ? "" : "s"}`)}${theme.fg("muted", ` · concurrency ${args.concurrency ?? "default"}`)}`, 0, 0);
}

function renderControlToolCall(args: HerdrSubagentsControlToolParams, theme: Theme): Text {
	const action = HERDR_ACTIONS[args.action];
	const runId = action.includeRunId ? ` ${theme.fg("muted", String(args.runId ?? ""))}` : "";
	return new Text(`${theme.fg("toolTitle", theme.bold(`herdr_subagents_control ${args.action}`))}${runId}`, 0, 0);
}

export function normalizeHerdrSubagentsArguments(args: unknown): HerdrSubagentsRunParams {
	if (!args || typeof args !== "object") return args as HerdrSubagentsRunParams;
	const legacy = args as Record<string, unknown>;
	if (Array.isArray(legacy.tasks) || typeof legacy.prompt !== "string" || legacy.action !== undefined) return args as HerdrSubagentsRunParams;
	if (Object.keys(legacy).some((key) => !["prompt", "agent", "label", "model", "thinking", "background"].includes(key))) return args as HerdrSubagentsRunParams;
	const label = typeof legacy.label === "string" ? legacy.label : undefined;
	return {
		tasks: [{
			name: label || "task",
			prompt: legacy.prompt,
			agent: legacy.agent as string,
			...(typeof legacy.model === "string" ? { model: legacy.model } : {}),
			...(legacy.thinking !== undefined ? { thinking: legacy.thinking as string } : {}),
		}],
		...(label ? { label } : {}),
		...(typeof legacy.background === "boolean" ? { background: legacy.background } : {}),
	};
}

function renderToolResult(result: AgentToolResult<unknown>, _options: ToolRenderResultOptions, theme: Theme): Container | Text {
	const batch = result.details as HerdrSubagentsBatchDetails | undefined;
	if (batch?.tasks && "effectiveConcurrency" in batch) {
		const container = new Container();
		const visual = statusVisual(batch.status);
		container.addChild(new Text(`${theme.fg("toolTitle", theme.bold(batch.label))} ${theme.fg(visual.color, batch.status)} · ${batch.tasks.length} settled · concurrency ${batch.effectiveConcurrency}`, 0, 0));
		for (const task of batch.tasks) container.addChild(new Text(`${statusVisual(task.status).glyph} ${task.name}: ${task.summary}`, 0, 0));
		return container;
	}
	const content = result.content[0];
	return new Text(content?.type === "text" ? content.text : "(no output)", 0, 0);
}

async function handleHerdrCommand(
	args: string,
	ctx: ExtensionCommandContext,
	fleet: FleetController,
	registeredExposure: { value?: "direct" | "model-only"; source: string },
	agentsDirectory = packageAgentsDir,
	configurationPaths?: ConfigurationPaths,
): Promise<void> {
	const section = args.trim() || "active";
	if (section === "active") {
		ctx.ui.notify(fleet.active ? activeRunText(fleet.active) : "No active Subagent run.", "info");
		return;
	}
	if (section === "history" || section.startsWith("history ")) {
		try {
			const cursor = section === "history" ? undefined : section.slice(8).trim();
			const page = await listSubagentHistoryPage(ctx.cwd, { cursor });
			ctx.ui.notify(`${historyPageText(page)}${page.nextCursor ? `\n/herdr-subagents history ${page.nextCursor}` : ""}`, "info");
		} catch (error) { ctx.ui.notify(error instanceof Error ? error.message : String(error), "error"); }
		return;
	}
	if (section.startsWith("focus ")) {
		if (!await fleet.focus(Number(section.slice(6).trim()))) ctx.ui.notify("That task is not active in a Herdr pane.", "warning");
		return;
	}
	if (section === "models") {
		await ctx.modelRegistry.refresh();
		const lines = ctx.modelRegistry.getAvailable().map((model) => `${model.provider}/${model.id}`).sort();
		ctx.ui.notify(lines.length ? `Available Pi models:\n${lines.join("\n")}` : "No authenticated Pi models are available.", "info");
		return;
	}
	const configuration = loadSubagentConfiguration(ctx.cwd, agentsDirectory, ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined, configurationPaths);
	if (section === "agents") {
		ctx.ui.notify(configuration.personas.map((persona) => `${persona.name}: ${persona.source}, ${persona.access}, model=${persona.model ?? "unresolved"} (${persona.modelSource}), thinking=${persona.thinking ?? "default"}, tools=${persona.tools?.join(",") ?? "none"}, packages=${persona.packages.join(",") || "none"} (${persona.packagesSource}), extensions=${persona.extensions.join(",") || "none"} (${persona.extensionsSource}), skills=${persona.skills.join(",") || "none"} (${persona.skillsSource})`).join("\n"), "info");
		return;
	}
	if (section === "settings") {
		const settings = configuration.settings;
		const values: Record<string, string | number | undefined> = { defaultConcurrency: settings.defaultConcurrency, maxConcurrency: settings.maxConcurrency, stalledWarningSeconds: settings.stalledWarningSeconds, abortGraceSeconds: settings.abortGraceSeconds, defaultModel: settings.defaultModel, defaultThinking: settings.defaultThinking };
		const lines = [`exposure=${registeredExposure.value ?? "Pi default"} (${registeredExposure.source}; loaded at extension registration)`, ...Object.entries(values).map(([key, value]) => `${key}=${String(value ?? "unset")} (${configuration.settingSources[key] ?? "built-in"})`)];
		if (configuration.diagnostics.length) lines.push("Diagnostics:", ...configuration.diagnostics);
		ctx.ui.notify(lines.join("\n"), "info");
		return;
	}
	ctx.ui.notify("Usage: /herdr-subagents active|history [cursor]|focus <task-number>|agents|models|settings", "warning");
}

export interface HerdrSubagentsExtensionDependencies {
	herdr?: HerdrAutomation;
	configurationCwd?: string;
	configurationPaths?: ConfigurationPaths;
	execute?: typeof executeHerdrSubagents;
	executeControl?: typeof executeHerdrSubagentsControl;
	discoverParentResources?: HerdrSubagentsToolDependencies["discoverParentResources"];
	isEditor?: (value: unknown) => boolean;
	createFleetWidget?: (lines: string[]) => Container;
	fleetWidgetRuntime?: FleetWidgetRuntime;
}

async function shutdownParentSession(options: { cwd: string; herdr: HerdrAutomation; owner: { sessionId?: string; processId: number }; fleet: FleetController; runtime?: SessionJobRuntime; sessionController: AbortController; controlControllers: Map<string, AbortController>; controlInFlight: Set<Promise<unknown>>; notify: (message: string) => void }): Promise<void> {
	options.sessionController.abort(new Error("Parent Pi session closed."));
	for (const controller of options.controlControllers.values()) controller.abort(new Error("Parent Pi session closed."));
	options.fleet.shutdown();
	await Promise.allSettled([...options.controlInFlight]);
	for (const job of options.runtime?.list() ?? []) {
		if (job.kind !== "herdr" || job.status !== "running") continue;
		await options.runtime!.cancel(job.id, "Parent Pi session closed.");
		options.runtime!.consume(job.id);
	}
	const cancellation = await cancelActiveSubagentRuns(options.cwd, options.herdr, { reason: "Parent Pi session closed.", owner: options.owner });
	for (const message of cancellation.cleanupErrors) options.notify(message);
}

function batchJobStatus(result: { details?: unknown; isError?: boolean }): Exclude<JobStatus, "running"> {
	const status = (result.details as { status?: unknown } | undefined)?.status;
	if (status === "completed") return "completed";
	if (status === "cancelled") return "cancelled";
	return result.isError ? "failed" : "completed";
}

type HerdrToolResponse = Awaited<ReturnType<typeof executeHerdrSubagents>>;

const HERDR_DELIVERY_MAX_BYTES = 12 * 1024;

function boundedDeliveryText(content: string, suffix: string): string {
	if (Buffer.byteLength(content, "utf8") <= HERDR_DELIVERY_MAX_BYTES) return content;
	const suffixText = `\n\n${suffix}`;
	const limit = HERDR_DELIVERY_MAX_BYTES - Buffer.byteLength(suffixText, "utf8");
	const points = Array.from(content);
	let low = 0;
	let high = points.length;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if (Buffer.byteLength(points.slice(0, middle).join(""), "utf8") <= limit) low = middle;
		else high = middle - 1;
	}
	return `${points.slice(0, low).join("")}${suffixText}`;
}

interface HerdrCompletionPayload {
	runId: string;
	status: JobStatus;
	result?: HerdrToolResponse;
	error?: string;
}

function herdrCompletionEntry(job: JobSnapshot<HerdrToolResponse>): CompletionEntry {
	return {
		id: job.id,
		group: "herdr-subagents",
		payload: { runId: job.id, status: job.status, result: job.result, error: job.error } satisfies HerdrCompletionPayload,
		render(entries) {
			const sections: string[] = [];
			const runs: Array<{ runId: string; status?: string }> = [];
			for (const entry of entries) {
				const payload = entry.payload as HerdrCompletionPayload;
				const response = payload.result;
				if (!response) {
					runs.push({ runId: entry.id, status: payload.status });
					sections.push(boundedDeliveryText(
						`Subagent run ${entry.id} ${payload.status}: ${payload.error ?? "No result was produced."}`,
						`Output was truncated. Use herdr_subagents_control status with run ID ${entry.id} for the durable result.`,
					));
					continue;
				}
				const details = response.details as Partial<HerdrSubagentsBatchDetails> & { errorMessage?: string };
				const runId = details.runId ?? entry.id;
				runs.push({ runId, status: details.status ?? payload.status });
				const lines: string[] = [];
				if (!details.tasks || !details.status) {
					const error = details.errorMessage ?? response.content.find((item) => item.type === "text")?.text ?? "Unknown Subagent failure.";
					lines.push(`Subagent run ${runId} failed: ${error}`);
				} else {
					lines.push(`Subagent run ${runId} ${details.status}.`);
					for (const task of details.tasks) {
						const diagnostic = task.error && !task.summary.includes(task.error) ? ` — ${task.error}` : "";
						lines.push(`- ${task.name}: ${task.status} — ${task.summary}${diagnostic}`);
					}
					if (details.documents?.length) {
						lines.push("Documents:", ...details.documents.map((document) => `- ${document.description}: ${document.path}`));
					}
					if (details.summary) lines.push(`Summary: ${details.summary}`);
				}
				sections.push(boundedDeliveryText(lines.join("\n"), `Output was truncated. Use herdr_subagents_control status with run ID ${runId} for the durable result.`));
			}
			return {
				customType: "herdr-subagents-run",
				content: sections.join("\n\n"),
				display: true,
				details: { runs, ...(runs.length === 1 ? runs[0] : {}) },
			};
		},
	};
}

function waitingInteractionEntry(runId: string, task: HerdrSubagentsBatchDetails["activity"][number], id: string): CompletionEntry {
	return {
		id,
		group: `herdr-subagents-waiting:${runId}`,
		payload: task,
		render(entries) {
			const tasks = entries.map((entry) => entry.payload as HerdrSubagentsBatchDetails["activity"][number]);
			const lines = [`Subagent run ${runId} needs interaction:`];
			for (const activity of tasks) {
				lines.push(`- ${activity.name}: ${activity.runtimeDiagnostic ?? "Provider interaction is required."}`);
			}
			lines.push("Focus the affected child pane to correct it, or cancel the run.");
			const content = boundedDeliveryText(lines.join("\n"), `Output was truncated. Use herdr_subagents_control status with run ID ${runId}.`);
			return {
				customType: "herdr-subagents-waiting",
				content,
				display: true,
				details: { runId, tasks },
			};
		},
	};
}

export function registerHerdrSubagents(pi: ExtensionAPI, dependencies: HerdrSubagentsExtensionDependencies = {}) {
	if (process.env.PI_HERDR_SUBAGENTS_CHILD === "1" || process.env.HERDR_ENV !== "1" || !process.env.HERDR_WORKSPACE_ID) return;
	const herdr = dependencies.herdr ?? new CliHerdrAutomation();
	const execute = dependencies.execute ?? executeHerdrSubagents;
	const executeControl = dependencies.executeControl ?? executeHerdrSubagentsControl;
	const registrationConfiguration = loadSubagentConfiguration(dependencies.configurationCwd ?? process.cwd(), packageAgentsDir, undefined, dependencies.configurationPaths);
	const exposure = registrationConfiguration.settings.exposure;
	const registeredExposure = { value: exposure, source: registrationConfiguration.settingSources.exposure ?? "Pi" };
	const isEditorComponent = dependencies.isEditor ?? ((value: unknown) => value instanceof Editor);
	const fleet = new FleetController(herdr, isEditorComponent, dependencies.createFleetWidget, dependencies.fleetWidgetRuntime);
	let jobs!: ReturnType<typeof bindSessionJobRuntime>;
	const controlControllers = new Map<string, AbortController>();
	const controlInFlight = new Set<Promise<unknown>>();
	let sessionController = new AbortController();
	let ownerSessionId: string | undefined;

	pi.on("session_shutdown", async (_event, ctx) => {
		await shutdownParentSession({ cwd: ctx.cwd, herdr, owner: { sessionId: ownerSessionId, processId: process.pid }, fleet, runtime: jobs.runtime(), sessionController, controlControllers, controlInFlight, notify: (message) => ctx.ui.notify(message, "error") });
	});
	jobs = bindSessionJobRuntime(pi, { cacheRefresh: cacheRefreshFromPi(piAi, piCodingAgent) });
	pi.on("session_start", (_event, ctx) => {
		sessionController.abort(new Error("Parent Pi session changed."));
		sessionController = new AbortController();
		ownerSessionId = jobs.requireRuntime().ownerId;
		fleet.bind(ctx.ui, ctx.mode === "tui");
	});

	pi.registerTool({
		name: "herdr_subagents",
		...(exposure ? { exposure } : {}),
		label: "Herdr Subagents",
		description: "Run ordered tasks in visible Herdr Pi panes with an explicit Persona per task: reviewer for independent reviews, explorer for investigation, and worker for foreground file changes. Do a handful of lookups or a small edit yourself; delegate work that benefits from a separate context or parallel read-only runs. When a question needs several whole files or documents read and only the conclusion matters, send it to explorer and ask for findings with file:line. Read files yourself when you are about to edit them. Supports serial execution and read-only parallelism. One run may be active per session, so put independent read-only tasks in one tasks list. Waits by default; background mode returns after durable acceptance and delivers the final result automatically.",
		promptSnippet: "Run focused work in visible Herdr subagents",
		parameters: HerdrSubagentsParams,
		prepareArguments: normalizeHerdrSubagentsArguments,

		async execute(_toolCallId, params: HerdrSubagentsRunParams, signal, onUpdate, ctx) {
			const runtime = jobs.requireRuntime();
			const validationError = validateRunParams(params);
			if (validationError) return { content: [{ type: "text" as const, text: validationError }], details: { errorMessage: validationError }, isError: true };
			if (signal?.aborted) {
				const text = signal.reason instanceof Error ? signal.reason.message : "Subagent tool call aborted.";
				return { content: [{ type: "text" as const, text }], details: { errorMessage: text }, isError: true };
			}
			const background = params.background === true;
			let backgroundConfiguration: ReturnType<typeof loadSubagentConfiguration> | undefined;
			const activeRun = runtime.list().find((job) => job.kind === "herdr" && job.status === "running");
			if (activeRun) {
				const text = `A Herdr Subagent run is already active: ${activeRun.id}. Inspect, focus, or cancel it before starting another run.`;
				return { content: [{ type: "text" as const, text }], details: { errorMessage: text, activeRunId: activeRun.id }, isError: true };
			}
			if (background) {
				const configuration = loadSubagentConfiguration(ctx.cwd, packageAgentsDir, ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined, dependencies.configurationPaths);
				backgroundConfiguration = configuration;
				const writers = params.tasks.flatMap((task) => {
					const persona = configuration.personas.find((candidate) => candidate.name === task.agent.trim());
					return persona?.access === "write" ? [`${JSON.stringify(task.name)} (agent=${persona.name})`] : [];
				});
				if (writers.length) {
					const text = `Background Herdr runs require read-only Personas: ${writers.join(", ")}. Run write-capable work in the foreground.`;
					return { content: [{ type: "text" as const, text }], details: { errorMessage: text, background: true }, isError: true };
				}
			}
			const runId = randomUUID();
			const waitingNoticeIds = new Set<string>();
			let accepted = !background;
			let detached = false;
			const abort = () => {
				if (!background || !accepted) void runtime.cancel(runId, signal?.reason instanceof Error ? signal.reason.message : "Subagent tool call aborted.");
			};
			signal?.addEventListener("abort", abort, { once: true });
			let handle: JobHandle<HerdrToolResponse, HerdrToolResponse>;
			try {
				handle = runtime.start<HerdrToolResponse, HerdrToolResponse>({
				id: runId,
				kind: "herdr",
				label: params.label?.trim() || "batch",
				foreground: !background,
				explicitAcceptance: background,
				async run(job) {
					let completed = false;
					try {
						const result = await execute(params, job.signal, (update) => {
							const details = update.details as HerdrSubagentsBatchDetails | undefined;
							if (details?.activity) fleet.sync(details);
							job.reportProgress(update);
							if (background && !accepted && !job.signal.aborted && (details?.status === "starting" || details?.status === "running")) {
								accepted = true;
								signal?.removeEventListener("abort", abort);
								job.accept();
							}
							if (background && details?.activity && !job.signal.aborted && jobs.runtime() === runtime) {
								for (const activity of details.activity) {
									if (activity.runtimeState !== "waiting_interaction" || !activity.currentAttemptId) continue;
									const noticeId = `${runId}:waiting:${activity.index}:${activity.currentAttemptId}`;
									if (waitingNoticeIds.has(noticeId)) continue;
									waitingNoticeIds.add(noticeId);
									jobs.enqueueDelivery(waitingInteractionEntry(runId, activity, noticeId));
								}
							}
							if (!detached) onUpdate?.(update);
						}, ctx, {
							agentsDirectory: packageAgentsDir,
							configurationPaths: dependencies.configurationPaths,
							herdr,
							configuration: backgroundConfiguration,
							owner: { sessionId: ownerSessionId, processId: process.pid },
							runId,
							discoverParentResources: dependencies.discoverParentResources,
							getLiveSkills: () => liveSkillReferences(pi),
							defaultExtensions: childDefaultExtensions(pi),
						});
						fleet.sync(result.details);
						completed = true;
						const resultStatus = (result.details as { status?: unknown } | undefined)?.status;
						const authoritative = isSettledRunStatus(resultStatus);
						return { status: batchJobStatus(result), result, authoritative };
					} finally {
						if (jobs.runtime() === runtime) for (const noticeId of waitingNoticeIds) jobs.suppressDelivery(noticeId);
						if (!completed) fleet.clearRun(runId);
					}
				},
				completion: background ? herdrCompletionEntry : undefined,
				});
			} catch (error) {
				signal?.removeEventListener("abort", abort);
				throw error;
			}
			try {
				if (background) {
					const acceptedSnapshot = await handle.accepted;
					if (acceptedSnapshot.status === "running") {
						detached = true;
						return {
							content: [{ type: "text" as const, text: `Started background Subagent run ${runId}. Completion resumes this session automatically; continue other work or end the turn instead of polling.` }],
							details: { runId, status: "running", background: true },
						};
					}
				}
				const settled = await handle.settled;
				runtime.consume(runId);
				if (settled.result) return settled.result;
				const text = settled.error ?? "Subagent run failed without a result.";
				return { content: [{ type: "text" as const, text }], details: { runId, errorMessage: text }, isError: true };
			} finally {
				signal?.removeEventListener("abort", abort);
			}
		},

		renderCall: renderToolCall,
		renderResult: renderToolResult,
	});

	pi.registerTool({
		name: "herdr_subagents_control",
		...(exposure ? { exposure } : {}),
		label: "Herdr Subagents Control",
		description: "Inspect Herdr Personas and runs. Query status or history, cancel active runs, or remove archived runs. Use herdr_subagents to start work.",
		parameters: HerdrSubagentsControlParams,

		async execute(_toolCallId, params: HerdrSubagentsControlToolParams, signal, onUpdate, ctx) {
			const executionId = randomUUID();
			const controller = new AbortController();
			controlControllers.set(executionId, controller);
			const runSignal = AbortSignal.any([controller.signal, sessionController.signal, ...(signal ? [signal] : [])]);
			const promise = executeControl(params, runSignal, (update) => {
				const details = update.details as HerdrSubagentsBatchDetails | undefined;
				if (details?.activity) fleet.sync(details);
				const updateText = update.content.find((item) => item.type === "text")?.text;
				const updateDetails = update.details as { warning?: string };
				if (updateDetails.warning || updateText?.includes("cleanup failed")) ctx.ui.notify(updateDetails.warning ?? updateText ?? "Subagent warning", "warning");
				onUpdate?.(update);
			}, ctx, {
				agentsDirectory: packageAgentsDir,
				configurationPaths: dependencies.configurationPaths,
				herdr,
				owner: { sessionId: ownerSessionId, processId: process.pid },
				cancelRun: async (runId) => {
					const reason = new Error("Subagent run cancelled through herdr_subagents_control.");
					const runtime = jobs.requireRuntime();
					const active = runtime.find<HerdrToolResponse>(runId);
					if (active?.kind === "herdr" && active.status === "running") {
						const settled = await runtime.cancel(runId, reason.message);
						runtime.consume(runId);
						fleet.clearRun(runId);
						return {
							cancelled: settled.status === "cancelled",
							settledStatus: settled.status,
							settledResult: settled.result,
							settledError: settled.error,
						};
					}
					const cancellation = await cancelActiveSubagentRuns(ctx.cwd, herdr, { reason: reason.message, owner: { sessionId: ownerSessionId, processId: process.pid }, runId });
					if (cancellation.cancelledRuns) {
						fleet.clearRun(runId);
					}
					return { cancelled: cancellation.cancelledRuns > 0, cleanupErrors: cancellation.cleanupErrors };
				},
			});
			controlInFlight.add(promise);
			const result = await promise.finally(() => { controlInFlight.delete(promise); controlControllers.delete(executionId); });
			fleet.sync(result.details);
			return result;
		},

		renderCall: renderControlToolCall,
		renderResult: renderToolResult,
	});

	pi.registerCommand("herdr-subagents", {
		description: "Inspect effective subagent agents, models, and settings",
		getArgumentCompletions: (prefix) => ["active", "history", "agents", "models", "settings", "focus "].filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value })),
		handler: (args, ctx) => handleHerdrCommand(args, ctx, fleet, registeredExposure, packageAgentsDir, dependencies.configurationPaths),
	});
}

export default registerHerdrSubagents;
