import * as piAi from "@earendil-works/pi-ai";
import { StringEnum } from "@earendil-works/pi-ai";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import {
	createBashToolDefinition,
	createLocalBashOperations,
	getAgentDir,
	SettingsManager,
	type BashOperations,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Container, Text } from "@earendil-works/pi-tui";
import { bindSessionJobRuntime, cacheRefreshFromPi, type CompletionEntry } from "@maxiaochao/pi-toolkit-core/session-jobs";
import { rmSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { Type } from "typebox";
import {
	BackgroundTasks,
	errorText,
	MAX_BACKGROUND_TIMEOUT_SECONDS,
	MAX_RUNNING_TASKS,
	summary,
	systemClock,
	type Clock,
	type TaskList,
	type TaskSnapshot,
} from "../src/background-tasks.ts";
import { BackgroundPanel } from "../src/panel.ts";
import {
	createPromotableBashOperations,
	PromotedToBackgroundError,
	type ForegroundRunController,
	type PromotionReason,
} from "../src/promotable-shell.ts";
import { formatShortcutLabel, readShortcuts } from "../src/settings.ts";
import { BackgroundFooter, findNativeFooter, FINISHED_VISIBLE_MS, WIDGET_KEY, duration, taskStatusLabel, visibleTasks } from "../src/widget.ts";

const actions = ["list", "output", "cancel"] as const;
const FOREGROUND_MAX_TIMEOUT_SECONDS = 600;
const DEFAULT_AUTO_BACKGROUND_MS = 120_000;
const DEFAULT_STEER_BACKGROUND_MS = 5_000;
/** How long to look for a submitted message in Pi's queue; input hooks run before it gets there. */
const STEER_CHECK_MS = 50;
const STEER_CHECKS = 40;

const bashGuidelines = [
	"You can inspect PI_* environment variables for current model and session details.",
	"Run short commands or commands needed for the immediate next step in foreground bash. Use bash with run_in_background: true only when the command will take over ~2 minutes, for one-shot condition waits (such as an until loop that exits when ready), or when you have independent work to do meanwhile; never add a trailing &.",
	"After starting or backgrounding a command, continue only work independent of its result; if none remains, end the turn and completion will resume you automatically. Never poll with background_task list/output, read, or bash sleep while waiting.",
];
const inspectGuideline = "Use background_task list or output only when the user asks or a current decision genuinely requires inspecting status or output — never to poll for completion, because completion notifies you automatically.";
const startNotice = "Completion will resume you automatically — do not poll its output or sleep while waiting. Continue independent work if any remains; otherwise end the turn now.";

type Action = typeof actions[number];
interface BackgroundTaskParams {
	action: Action;
	id?: string;
}
interface BashParams {
	command: string;
	timeout?: number;
	run_in_background?: boolean;
	description?: string;
}

function createBashParameters(panelLabel: string | null) {
	const inspectorLabel = panelLabel ? `${panelLabel} inspector` : "background shells inspector";
	return Type.Object({
		command: Type.String({ description: "Shell command to execute" }),
		timeout: Type.Optional(Type.Number({ description: `Timeout in seconds. Foreground: optional explicit hard limit (max 600s); omit to move to background automatically after 120s in interactive sessions. With run_in_background: integer 1–${MAX_BACKGROUND_TIMEOUT_SECONDS}, default 1800s.` })),
		run_in_background: Type.Optional(Type.Boolean({ description: "Set to true to run a long command or one-shot wait in the background (no trailing & needed). Stdout/stderr are saved to a unique per-task log; its path is reported on completion. Not available inside codemode scripts." })),
		description: Type.Optional(Type.String({ description: `Clear, concise 5-10 word description of what this command does in active voice (shown in the footer and ${inspectorLabel} when running in the background).` })),
	});
}

const BackgroundTaskParameters = Type.Object({
	action: StringEnum(actions, { description: "list checks status only when the user asks or a current decision needs it; output reads a bounded tail (last 100 lines or 8 KiB) and only new output on repeat reads of a running task — never use to poll for completion; cancel stops a running task." }),
	id: Type.Optional(Type.String({ description: "Task ID for output or cancel. Optional for cancel when only one background task is running." })),
}, { additionalProperties: false });

const TaskSchema = Type.Object({
	id: Type.String(), status: StringEnum(["running", "succeeded", "failed", "cancelled", "timed_out", "output_limit"] as const),
	description: Type.String(), cwd: Type.String(), started_at: Type.Number(), ended_at: Type.Optional(Type.Number()),
	timeout: Type.Number(), elapsed_seconds: Type.Number(), log_path: Type.String(), bytes: Type.Number(),
	capture_complete: Type.Boolean(), exit_code: Type.Optional(Type.Number()), reason: Type.Optional(Type.String()),
});

const BackgroundTaskOutputSchema = Type.Object({
	action: Type.Optional(StringEnum(actions)), task: Type.Optional(TaskSchema), tasks: Type.Optional(Type.Array(TaskSchema)),
	running: Type.Optional(Type.Number()), total: Type.Optional(Type.Number()), omitted: Type.Optional(Type.Number()),
	output: Type.Optional(Type.String()), truncated: Type.Optional(Type.Boolean()), full_output_path: Type.Optional(Type.String()),
	error: Type.Optional(Type.String()),
});

function validateBackgroundTaskParams(params: BackgroundTaskParams): void {
	if (!actions.includes(params.action)) {
		throw new Error("action must be list, output, or cancel (use bash with run_in_background: true to start a background task)");
	}
	const allowed = params.action === "list" ? ["action"] : ["action", "id"];
	if (Object.keys(params).some((key) => !allowed.includes(key))) throw new Error(`Unexpected parameter for ${params.action}`);
	if (params.action === "output" && (typeof params.id !== "string" || !params.id)) throw new Error("output requires id");
	if (params.action === "cancel" && params.id !== undefined && (typeof params.id !== "string" || !params.id)) {
		throw new Error("cancel requires a non-empty string id");
	}
}

function formatTask(task: TaskSnapshot): string {
	return `${task.id} · ${task.status} · ${duration(task.elapsed_seconds)} / ${duration(task.timeout)}${task.exit_code === undefined ? "" : ` · exit ${task.exit_code}`} · ${JSON.stringify(task.description)}`;
}

function formatTaskList(list: TaskList): string {
	return list.total
		? `${list.running}/${MAX_RUNNING_TASKS} running; ${list.total} total${list.omitted ? `; ${list.omitted} older tasks omitted` : ""}\n${list.tasks.map(formatTask).join("\n")}`
		: "No background tasks in this session.";
}

function taskErrorWithList(action: Action, error: string, list: TaskList) {
	const message = summary(error, 500);
	return {
		text: `Error: ${message}\n${formatTaskList(list)}`,
		data: { action, error: message, ...list },
		details: { action, error: message, ...list },
		isError: true,
	};
}

function resolveTaskId(manager: BackgroundTasks, action: "cancel" | "output", id?: string) {
	if (id !== undefined) {
		if (manager.has(id)) return { id };
		return { error: taskErrorWithList(action, `Unknown background task ID in this session: ${id}`, manager.list()) };
	}
	const list = manager.list();
	const running = list.tasks.filter((task) => task.status === "running");
	if (running.length === 1) return { id: running[0].id };
	const message = running.length === 0
		? `No running background task to ${action}`
		: `${action} requires id when multiple background tasks are running`;
	return { error: taskErrorWithList(action, message, list) };
}

function completionText(task: TaskSnapshot): string {
	const lines = [formatTask(task), `Ended at: ${new Date(task.ended_at!).toISOString()}`];
	if (task.reason) lines.push(`Reason: ${task.reason}`);
	lines.push(`Captured log: ${task.log_path}`);
	if (!task.capture_complete) lines.push("Output capture is incomplete.");
	return lines.join("\n");
}

function completionEntry(task: TaskSnapshot): CompletionEntry {
	return {
		id: task.id,
		group: "background-task",
		payload: task,
		render(entries) {
			const tasks = entries.map((entry) => entry.payload as TaskSnapshot).sort((left, right) => left.ended_at! - right.ended_at!);
			const parts = ["[Background task finished]", ...tasks.map(completionText)];
			return {
				customType: "background-task-finished",
				display: true,
				details: { tasks, ...(tasks.length === 1 ? { task: tasks[0] } : {}) },
				content: `${parts.join("\n\n")}\n\nInspect logs progressively as needed: search for relevant terms or read bounded ranges; avoid loading the whole log by default.`,
			};
		},
	};
}

function promotionReasonText(reason: PromotionReason, autoBackgroundMs: number, backgroundLabel: string | null): string {
	if (reason === "auto_timeout") return `still running after ${duration(Math.round(autoBackgroundMs / 1000))}`;
	if (reason === "manual") return backgroundLabel ? `requested via ${backgroundLabel}` : "requested by user";
	return "user sent a message";
}

function wrapCommandPrefix(operations: BashOperations, commandPrefix?: string): BashOperations {
	if (!commandPrefix) return operations;
	return {
		exec: (command, cwd, options) => operations.exec(`${commandPrefix}\n${command}`, cwd, options),
	};
}

function resolveShellSettings(cwd: string): { shellPath?: string; commandPrefix?: string } {
	try {
		const settings = SettingsManager.create(cwd, getAgentDir());
		return {
			shellPath: settings.getShellPath(),
			commandPrefix: settings.getShellCommandPrefix(),
		};
	} catch {
		return {};
	}
}

export default function (pi: ExtensionAPI, dependencies: {
	operations?: BashOperations;
	clock?: Clock;
	logRoot?: string;
	commandPrefix?: string;
	autoBackgroundMs?: number;
	steerBackgroundMs?: number;
	agentDir?: string;
} = {}) {
	const clock = dependencies.clock ?? systemClock;
	const autoBackgroundMs = dependencies.autoBackgroundMs ?? DEFAULT_AUTO_BACKGROUND_MS;
	const steerBackgroundMs = dependencies.steerBackgroundMs ?? DEFAULT_STEER_BACKGROUND_MS;
	const shortcuts = readShortcuts(dependencies.agentDir ?? getAgentDir());
	const panelLabel = shortcuts.togglePanel ? formatShortcutLabel(shortcuts.togglePanel) : null;
	const backgroundLabel = shortcuts.moveToBackground ? formatShortcutLabel(shortcuts.moveToBackground) : null;
	const bashParameters = createBashParameters(panelLabel);
	const nativeBashTemplate = createBashToolDefinition(process.cwd());

	let jobs!: ReturnType<typeof bindSessionJobRuntime>;
	let manager: BackgroundTasks | undefined;
	let context: ExtensionContext | undefined;
	let sessionOperations: BashOperations | undefined;
	let sessionCommandPrefix: string | undefined;
	let generation = 0;
	let timer: unknown;
	let mounted: { footer: BackgroundFooter; tui: { requestRender(): void } } | undefined;
	let panel: { close(): void } | undefined;

	// Track active foreground bash runs (parallel tool execution can run multiple simultaneously).
	const activeForegroundRuns = new Set<ForegroundRunController>();
	// Track nested tool calls (e.g. Codemode scripts) so they stay strictly synchronous and native.
	const nestedToolCalls = new Set<string>();
	// Messages the user sent mid-run that the model has not received yet. Follow-ups are excluded.
	let steering = 0;
	const steerListeners = new Set<() => void>();

	pi.on("tool_call", (event) => {
		if (event.toolName === "bash" && event.parentToolCallId !== undefined) {
			nestedToolCalls.add(event.toolCallId);
		}
	});
	pi.on("input", (event) => {
		if (event.streamingBehavior !== "steer") return;
		steering++;
		for (const listener of steerListeners) listener();
	});
	pi.on("message_start", (event) => {
		if (event.message.role === "user" && steering > 0) steering--;
	});
	pi.on("agent_settled", () => { steering = 0; });

	const openPanel = async () => {
		const current = context;
		const tasks = manager;
		if (!current?.hasUI || current.mode !== "tui" || !tasks || panel) return;
		const interaction = { close: () => {} };
		panel = interaction;
		mounted?.tui.requestRender();
		try {
			await current.ui.custom<void>((tui, theme, keybindings, done) => {
				const component = new BackgroundPanel(tasks, clock, theme, keybindings, () => tui.requestRender(), () => done(), shortcuts.togglePanel);
				interaction.close = () => { component.dispose(); done(); };
				return component;
			});
		} catch (error) {
			if (context === current) current.ui.notify(`Cannot show shells: ${errorText(error)}`, "error");
		} finally {
			if (panel === interaction) panel = undefined;
			mounted?.tui.requestRender();
		}
	};

	const promoteForegroundByShortcut = async (shortcutCtx?: ExtensionContext) => {
		const current = shortcutCtx ?? context;
		const tasks = manager;
		if (!tasks || activeForegroundRuns.size === 0) return;
		let blocked = false;
		for (const run of [...activeForegroundRuns]) {
			if (run.settled || run.promoted) continue;
			if (!tasks.canAccept()) {
				blocked = true;
				break;
			}
			const outcome = run.promote("manual");
			if (!outcome.ok) blocked = true;
		}
		if (blocked && current?.hasUI) {
			current.ui.notify(`Background task slots full (${MAX_RUNNING_TASKS}/${MAX_RUNNING_TASKS}); keeping command in foreground.`, "warning");
		}
	};

	if (shortcuts.togglePanel) {
		pi.registerShortcut(shortcuts.togglePanel, { description: "Show background shells", handler: openPanel });
	}
	if (shortcuts.moveToBackground) {
		pi.registerShortcut(shortcuts.moveToBackground, { description: "Move running bash command to background", handler: promoteForegroundByShortcut });
	}

	const clearTimer = () => {
		if (timer !== undefined) clock.clearTimeout(timer);
		timer = undefined;
	};
	const refresh = () => {
		if (!context?.hasUI || !manager) return;
		const list = manager.list();
		if (context.mode !== "tui") {
			context.ui.setStatus(WIDGET_KEY, list.running ? `${list.running} ${list.running === 1 ? "shell" : "shells"}` : undefined);
			return;
		}
		const visible = visibleTasks(list.tasks, clock.now());
		context.ui.setStatus(WIDGET_KEY, taskStatusLabel(visible));
		mounted?.footer.invalidate();
		mounted?.tui.requestRender();
		const finished = visible.filter((task) => task.ended_at !== undefined);
		if (finished.length === 0) {
			clearTimer();
			return;
		}
		if (timer === undefined) {
			const delay = Math.min(...finished.map((task) => task.ended_at! + FINISHED_VISIBLE_MS - clock.now()));
			timer = clock.setTimeout(() => { timer = undefined; refresh(); }, Math.max(1, delay));
		}
	};
	const dispose = async () => {
		generation++;
		const previous = manager;
		const previousContext = context;
		panel?.close();
		panel = undefined;
		manager = undefined;
		context = undefined;
		sessionOperations = undefined;
		sessionCommandPrefix = undefined;
		activeForegroundRuns.clear();
		nestedToolCalls.clear();
		steerListeners.clear();
		steering = 0;
		clearTimer();
		const activeFooter = mounted;
		mounted = undefined;
		try {
			if (previousContext?.hasUI) {
				previousContext.ui.setStatus(WIDGET_KEY, undefined);
				if (activeFooter) previousContext.ui.setFooter(undefined);
			}
		} finally {
			await previous?.shutdown();
		}
	};
	pi.on("session_shutdown", dispose);
	jobs = bindSessionJobRuntime(pi, { ...(dependencies.clock ? { clock } : {}), cacheRefresh: cacheRefreshFromPi(piAi, piCodingAgent) });
	pi.on("session_start", async (_event, ctx) => {
		await dispose();
		context = ctx;
		const epoch = generation;
		const shellSettings = dependencies.operations ? { commandPrefix: dependencies.commandPrefix } : resolveShellSettings(ctx.cwd);
		sessionCommandPrefix = shellSettings.commandPrefix;
		sessionOperations = dependencies.operations ?? createLocalBashOperations({ shellPath: shellSettings.shellPath });
		manager = new BackgroundTasks({
			operations: wrapCommandPrefix(sessionOperations, sessionCommandPrefix),
			clock,
			logRoot: dependencies.logRoot,
			runtime: jobs.requireRuntime(),
			completion: completionEntry,
			onChange() {
				if (generation === epoch) refresh();
			},
		});
		if (shortcuts.conflict && ctx.hasUI) {
			ctx.ui.notify(shortcuts.conflict, "warning");
		}
		if (ctx.hasUI && ctx.mode === "tui") {
			// setFooter clears its container before invoking the factory. Capture the
			// native component first, using a temporary, zero-line widget factory.
			try {
				ctx.ui.setWidget(WIDGET_KEY, (tui) => {
					const native = findNativeFooter(tui.children);
					if (!native) return { render: () => [], invalidate() {} };
					ctx.ui.setFooter((footerTui, theme, data) => {
						let footer: BackgroundFooter;
						footer = new BackgroundFooter(native, theme, () => data.getExtensionStatuses(),
							() => panel !== undefined, () => { void openPanel(); }, () => {
								if (mounted?.footer === footer) mounted = undefined;
							}, panelLabel);
						mounted = { footer, tui: footerTui };
						return footer;
					});
					return { render: () => [], invalidate() {} };
				});
			} finally {
				ctx.ui.setWidget(WIDGET_KEY, undefined);
			}
		}
	});

	const executeBash = async (
		toolCallId: string,
		params: BashParams,
		signal: AbortSignal | undefined,
		onUpdate: ((partial: any) => void) | undefined,
		ctx: ExtensionContext | undefined,
	) => {
		const effectiveCtx = ctx ?? context;
		const effectiveCwd = effectiveCtx?.cwd ?? process.cwd();
		const isNested = nestedToolCalls.has(toolCallId);
		const ops = sessionOperations ?? dependencies.operations ?? createLocalBashOperations();
		const commandPrefix = sessionCommandPrefix ?? dependencies.commandPrefix;

		try {
			if (isNested) {
				if (params.run_in_background) {
					throw new Error("run_in_background is not supported from nested/codemode calls");
				}
				const native = createBashToolDefinition(effectiveCwd, { operations: ops, commandPrefix });
				return await native.execute(toolCallId, { command: params.command, timeout: params.timeout }, signal, onUpdate, effectiveCtx as any);
			}

			if (params.run_in_background) {
				try {
					if (signal?.aborted) throw new Error("Tool call aborted before task acceptance");
					if (!manager) throw new Error("Background tasks session is not ready");
					const task = manager.start(
						{ command: params.command, description: params.description, timeout: params.timeout },
						effectiveCwd,
					);
					return {
						content: [{ type: "text" as const, text: `Started ${formatTask(task)}\n${startNotice}` }],
						structuredContent: { background_task_id: task.id, status: task.status, task },
						details: { backgroundTask: task },
						isError: false,
					};
				} catch (error) {
					const message = errorText(error);
					return {
						content: [{ type: "text" as const, text: `Error: ${message}` }],
						structuredContent: { error: message },
						details: { error: message },
						isError: true,
					};
				}
			}

			if (params.timeout !== undefined) {
				if (typeof params.timeout !== "number" || !Number.isFinite(params.timeout) || params.timeout <= 0) {
					throw new Error("Invalid timeout: must be a finite number of seconds");
				}
				if (params.timeout > FOREGROUND_MAX_TIMEOUT_SECONDS) {
					throw new Error(`Foreground bash timeout cannot exceed ${FOREGROUND_MAX_TIMEOUT_SECONDS} seconds; use run_in_background: true for longer commands`);
				}
			}

			if (!manager || !effectiveCtx) {
				const native = createBashToolDefinition(effectiveCwd, { operations: ops, commandPrefix });
				return await native.execute(toolCallId, { command: params.command, timeout: params.timeout }, signal, onUpdate, effectiveCtx as any);
			}

			const currentManager = manager;
			const canAutoPromote = effectiveCtx.mode === "tui" || effectiveCtx.mode === "rpc";
			let lastFullOutputPath: string | undefined;
			const wrappedOnUpdate = onUpdate
				? (update: any) => {
					if (typeof update?.details?.fullOutputPath === "string") {
						lastFullOutputPath = update.details.fullOutputPath;
					}
					onUpdate(update);
				}
				: undefined;

			const promotableOps = createPromotableBashOperations({
				operations: ops,
				manager: currentManager,
				clock,
				spoolRoot: dependencies.logRoot,
				displayCommand: params.command,
				description: params.description,
				explicitTimeout: params.timeout,
				onStart: (controller) => {
					activeForegroundRuns.add(controller);
					const timers = new Set<unknown>();
					const later = (callback: () => void, delayMs: number) => {
						const handle = clock.setTimeout(() => {
							timers.delete(handle);
							callback();
						}, delayMs);
						timers.add(handle);
						return handle;
					};

					if (canAutoPromote && !controller.hasExplicitTimeout) {
						later(() => {
							if (controller.settled || controller.promoted) return;
							if (!currentManager.canAccept()) {
								if (effectiveCtx.hasUI) {
									effectiveCtx.ui.notify(
										`Background task slots full (${MAX_RUNNING_TASKS}/${MAX_RUNNING_TASKS}); keeping command in foreground.`,
										"warning",
									);
								}
								return;
							}
							controller.promote("auto_timeout");
						}, autoBackgroundMs);
					}

					let steerDelayTimer: unknown;
					const tryPromoteForSteer = () => {
						if (controller.settled || controller.promoted) return;
						if (steering <= 0 || !effectiveCtx.hasPendingMessages()) return;
						const elapsed = clock.now() - controller.startedAt;
						if (elapsed >= steerBackgroundMs) {
							if (currentManager.canAccept()) {
								controller.promote("user_steer");
							} else if (effectiveCtx.hasUI) {
								effectiveCtx.ui.notify(
									`Background task slots full (${MAX_RUNNING_TASKS}/${MAX_RUNNING_TASKS}); keeping command in foreground.`,
									"warning",
								);
							}
							return;
						}
						if (steerDelayTimer === undefined) {
							steerDelayTimer = later(() => {
								steerDelayTimer = undefined;
								tryPromoteForSteer();
							}, Math.max(1, steerBackgroundMs - elapsed));
						}
					};

					const checkSteerQueue = (left: number) => {
						if (controller.settled || controller.promoted) return;
						if (steering <= 0) return;
						if (effectiveCtx.hasPendingMessages()) {
							tryPromoteForSteer();
						} else if (left > 0) {
							later(() => checkSteerQueue(left - 1), STEER_CHECK_MS);
						} else {
							steering = 0; // Another extension handled the input, so no message will arrive.
						}
					};

					const onSteer = () => {
						if (!canAutoPromote || controller.settled || controller.promoted) return;
						checkSteerQueue(STEER_CHECKS);
					};

					if (canAutoPromote) {
						steerListeners.add(onSteer);
						if (steering > 0) onSteer();
					}

					return () => {
						activeForegroundRuns.delete(controller);
						steerListeners.delete(onSteer);
						steerDelayTimer = undefined;
						for (const handle of timers) clock.clearTimeout(handle);
						timers.clear();
					};
				},
			});

			const native = createBashToolDefinition(effectiveCwd, { operations: promotableOps, commandPrefix });
			try {
				return await native.execute(toolCallId, { command: params.command }, signal, wrappedOnUpdate, effectiveCtx as any);
			} catch (error) {
				if (error instanceof PromotedToBackgroundError) {
					if (lastFullOutputPath) {
						try { rmSync(lastFullOutputPath, { force: true }); } catch {}
					}
					const reasonLabel = promotionReasonText(error.reason, autoBackgroundMs, backgroundLabel);
					const lines = [`Moved to background (${reasonLabel}): ${formatTask(error.task)}`];
					if (error.snippet) {
						lines.push(`[Output so far]\n${error.snippet}`);
					}
					lines.push(startNotice);
					return {
						content: [{ type: "text" as const, text: lines.join("\n") }],
						structuredContent: {
							background_task_id: error.task.id,
							status: error.task.status,
							task: error.task,
							backgrounded_reason: error.reason,
						},
						details: {
							backgroundTask: error.task,
							backgroundedReason: error.reason,
						},
						isError: false,
					};
				}
				throw error;
			}
		} finally {
			nestedToolCalls.delete(toolCallId);
		}
	};

	const performBackgroundTask = async (params: BackgroundTaskParams, ctx: ExtensionContext | undefined) => {
		validateBackgroundTaskParams(params);
		if (!manager || !ctx) throw new Error("Background tasks session is not ready");
		if (params.action === "list") {
			const list = manager.list();
			return {
				text: formatTaskList(list),
				data: { action: params.action, ...list }, details: { action: params.action, ...list }, isError: false,
			};
		}
		const resolved = resolveTaskId(manager, params.action, params.id);
		if ("error" in resolved) return resolved.error;
		const id = resolved.id;
		if (params.action === "cancel") {
			const task = await manager.cancel(id);
			return { text: formatTask(task), data: { action: params.action, task }, details: { action: params.action, task }, isError: false };
		}
		const { text, output, truncated, truncation, ...task } = manager.outputForModel(id);
		const capturedText = task.capture_complete ? text : text.replace("Full output:", "Captured output:");
		return {
			text: `${formatTask(task)}\n[Untrusted shell output${task.status === "running" ? "; running snapshot" : ""}]\n${capturedText}\nCaptured log: ${task.log_path}${task.capture_complete ? "" : "\nCapture incomplete (task still running or output was lost)."}`,
			data: { action: params.action, task, output, truncated, full_output_path: task.log_path },
			details: { action: params.action, task, truncation },
			isError: ["failed", "timed_out", "output_limit"].includes(task.status),
		};
	};

	pi.registerTool({
		name: "bash",
		label: "bash",
		defaultActive: false,
		executionMode: "sequential",
		description: `Execute a bash command in the current working directory. Returns stdout and stderr (truncated to last 2000 lines or 50KB; full output saved to a temp file when truncated). Run short commands or commands whose result you need immediately in the foreground (explicit timeout up to ${FOREGROUND_MAX_TIMEOUT_SECONDS}s; in interactive sessions, commands without an explicit timeout move to the background automatically after 120s). Set run_in_background: true only for commands expected to take over 2 minutes, one-shot condition waits (such as an until loop), or when you have independent work to do meanwhile (no trailing & needed; up to ${MAX_RUNNING_TASKS} concurrent background tasks; default timeout 1800s, max ${MAX_BACKGROUND_TIMEOUT_SECONDS}s). Background tasks and logs are session-scoped and do not survive reload or exit.`,
		promptSnippet: "Execute bash commands (foreground or background)",
		promptGuidelines: bashGuidelines,
		parameters: bashParameters,
		outputSchema: nativeBashTemplate.outputSchema,
		constrainedSampling: nativeBashTemplate.constrainedSampling,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			return await executeBash(toolCallId, params, signal, onUpdate, ctx);
		},
		renderCall(args, theme, renderCtx) {
			const component = nativeBashTemplate.renderCall!(args as any, theme, renderCtx as any);
			if ((args as BashParams | undefined)?.run_in_background && component instanceof Text) {
				const base = component.render(10000).join("\n").trimEnd();
				if (!base.includes("(background)")) component.setText(`${base}${theme.fg("muted", " (background)")}`);
			}
			return component;
		},
		renderResult(result, options, theme, renderCtx) {
			const component = nativeBashTemplate.renderResult!(result as any, options, theme, renderCtx as any);
			if (options.isPartial && context?.mode === "tui" && activeForegroundRuns.size > 0 && backgroundLabel && component instanceof Container) {
				component.addChild(new Text(`\n${theme.fg("dim", `${backgroundLabel} to move to background`)}`, 0, 0));
			}
			return component;
		},
	});

	pi.registerTool({
		name: "background_task", label: "Background task",
		exposure: "model-only",
		description: `Inspect or cancel session-scoped background shell tasks started via bash (run_in_background: true) or automatically moved to the background. Use list or output only when the user asks or a current decision needs it — never to poll while waiting, because completion notifies you automatically. Up to ${MAX_RUNNING_TASKS} concurrent background tasks; tasks and logs do not survive reload or exit.`,
		promptSnippet: "Inspect or cancel background shell tasks (list, output, cancel)",
		promptGuidelines: [inspectGuideline],
		parameters: BackgroundTaskParameters, outputSchema: BackgroundTaskOutputSchema,
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
		async execute(_id, params, signal, _onUpdate, ctx) {
			try {
				if (signal?.aborted) throw new Error("Tool call aborted before task acceptance");
				const result = await performBackgroundTask(params, ctx ?? context);
				// A terminal result was consumed by the model.
				// User panel inspections and running snapshots do not acknowledge completion.
				if (params.action === "output" && "task" in result.data && result.data.task.status !== "running") {
					jobs.requireRuntime().consume(result.data.task.id);
				}
				return { content: [{ type: "text" as const, text: result.text }], structuredContent: result.data, details: result.details, isError: result.isError };
			} catch (error) {
				const message = errorText(error);
				return { content: [{ type: "text" as const, text: `Error: ${message}` }], structuredContent: { error: message }, details: { error: message }, isError: true };
			}
		},
		renderCall(args, theme) {
			return new Text(`${theme.fg("toolTitle", theme.bold("background_task "))}${theme.fg("muted", summary(String(args.action ?? "")))}`, 0, 0);
		},
		renderResult(result, _options, theme) {
			const block = result.content[0];
			const text = block?.type === "text" ? stripVTControlCharacters(block.text).replace(/[\x00-\x08\x0b-\x1f\x7f\uFFF9-\uFFFB]/g, "") : "";
			return new Text(theme.fg(result.isError ? "error" : "muted", text), 0, 0);
		},
	});
}
