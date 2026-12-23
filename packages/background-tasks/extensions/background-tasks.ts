import * as piAi from "@earendil-works/pi-ai";
import { StringEnum } from "@earendil-works/pi-ai";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import { createLocalBashOperations, type BashOperations, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { bindSessionJobRuntime, cacheRefreshFromPi, type CompletionEntry } from "@maxiaochao/pi-toolkit-core/session-jobs";
import { stripVTControlCharacters } from "node:util";
import { Type } from "typebox";
import { BackgroundTasks, errorText, summary, systemClock, type Clock, type TaskList, type TaskSnapshot } from "../src/background-tasks.ts";
import { BackgroundPanel } from "../src/panel.ts";
import { BackgroundFooter, findNativeFooter, FINISHED_VISIBLE_MS, WIDGET_KEY, duration, taskStatusLabel, visibleTasks } from "../src/widget.ts";

const actions = ["start", "wait", "list", "output", "cancel"] as const;
const waitGuideline = "After starting background_task, continue only work independent of its result. If none remains and the next step needs the result within a few minutes, use background_task wait; otherwise end the turn, and completion resumes the agent automatically. Use background_task list or output only when needed for a current decision, never to poll for completion. Do not use Bash sleep or log-tail commands as a substitute.";
const startNotice = "Completion will resume you automatically. Continue independent work if any remains; otherwise use wait if the next step needs this result soon, or end the turn now.";
const WAIT_MAX_SECONDS = 240;
/** How long to look for a submitted message in Pi's queue; input hooks run before it gets there. */
const STEER_CHECK_MS = 50;
const STEER_CHECKS = 40;
type Action = typeof actions[number];
interface Params {
	action: Action;
	command?: string;
	description?: string;
	cwd?: string;
	timeout?: number;
	id?: string;
}
const Parameters = Type.Object({
	action: StringEnum(actions, { description: "start returns a task ID immediately; wait returns when the task ends, the user sends a message, or after at most 4 minutes, and never stops the task; list checks status only for a current decision; output reads a bounded tail only when its content is needed, and only new output on repeat reads of a running task; cancel stops one task." }),
	command: Type.Optional(Type.String({ description: "Shell command for start; may be multi-line. Runs locally, with stdin closed. Stdout/stderr are saved to a unique per-task log; its path is reported on completion." })),
	description: Type.Optional(Type.String({ description: "Short display label for start" })),
	cwd: Type.Optional(Type.String({ description: "Working directory for start; defaults to the session directory. Relative paths resolve from it." })),
	timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: 7200, description: "Runtime limit for start, in seconds: default 1800 (30 minutes), maximum 7200 (2 hours); no unlimited mode. For wait: longest wait in seconds, default and maximum 240" })),
	id: Type.Optional(Type.String({ description: "Task ID for wait, output or cancel. Optional for wait and cancel when only one background task is running; output returns a bounded snapshot (last 100 lines or 8 KiB) and the captured log path." })),
}, { additionalProperties: false });
const TaskSchema = Type.Object({
	id: Type.String(), status: StringEnum(["running", "succeeded", "failed", "cancelled", "timed_out", "output_limit"] as const),
	description: Type.String(), cwd: Type.String(), started_at: Type.Number(), ended_at: Type.Optional(Type.Number()),
	timeout: Type.Number(), elapsed_seconds: Type.Number(), log_path: Type.String(), bytes: Type.Number(),
	capture_complete: Type.Boolean(), exit_code: Type.Optional(Type.Number()), reason: Type.Optional(Type.String()),
});
const OutputSchema = Type.Object({
	action: Type.Optional(StringEnum(actions)), task: Type.Optional(TaskSchema), tasks: Type.Optional(Type.Array(TaskSchema)),
	running: Type.Optional(Type.Number()), total: Type.Optional(Type.Number()), omitted: Type.Optional(Type.Number()),
	output: Type.Optional(Type.String()), truncated: Type.Optional(Type.Boolean()), full_output_path: Type.Optional(Type.String()),
	error: Type.Optional(Type.String()),
});

function validate(params: Params): void {
	if (!actions.includes(params.action)) throw new Error("action must be start, wait, list, output, or cancel");
	const allowed = params.action === "start" ? ["action", "command", "description", "cwd", "timeout"]
		: params.action === "list" ? ["action"]
		: params.action === "wait" ? ["action", "id", "timeout"] : ["action", "id"];
	if (Object.keys(params).some((key) => !allowed.includes(key))) throw new Error(`Unexpected parameter for ${params.action}`);
	if (params.action === "start" && typeof params.command !== "string") throw new Error("start requires command");
	if (params.action === "output" && (typeof params.id !== "string" || !params.id)) throw new Error("output requires id");
	if ((params.action === "wait" || params.action === "cancel") && params.id !== undefined && (typeof params.id !== "string" || !params.id)) {
		throw new Error(`${params.action} requires a non-empty string id`);
	}
}

function formatTask(task: TaskSnapshot): string {
	return `${task.id} · ${task.status} · ${duration(task.elapsed_seconds)} / ${duration(task.timeout)}${task.exit_code === undefined ? "" : ` · exit ${task.exit_code}`} · ${JSON.stringify(task.description)}`;
}

function formatTaskList(list: TaskList): string {
	return list.total
		? `${list.running}/2 running; ${list.total} total${list.omitted ? `; ${list.omitted} older tasks omitted` : ""}\n${list.tasks.map(formatTask).join("\n")}`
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

function resolveTaskId(manager: BackgroundTasks, action: "wait" | "cancel" | "output", id?: string) {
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

export default function (pi: ExtensionAPI, dependencies: {
	operations?: BashOperations;
	clock?: Clock;
	logRoot?: string;
} = {}) {
	const clock = dependencies.clock ?? systemClock;
	let jobs!: ReturnType<typeof bindSessionJobRuntime>;
	let manager: BackgroundTasks | undefined;
	let context: ExtensionContext | undefined;
	let generation = 0;
	let timer: unknown;
	let mounted: { footer: BackgroundFooter; tui: { requestRender(): void } } | undefined;
	let panel: { close(): void } | undefined;
	// Messages the user sent mid-run that the model has not received yet. Follow-ups are excluded: they ask to wait for the agent.
	let steering = 0;
	const steerListeners = new Set<() => void>();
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
				const component = new BackgroundPanel(tasks, clock, theme, keybindings, () => tui.requestRender(), () => done());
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
	pi.registerShortcut("alt+j", { description: "Show background shells", handler: openPanel });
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
		manager = new BackgroundTasks({
			operations: dependencies.operations ?? createLocalBashOperations(), clock, logRoot: dependencies.logRoot,
			runtime: jobs.requireRuntime(),
			completion: completionEntry,
			onChange() {
				if (generation === epoch) refresh();
			},
		});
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
							});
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
	/** Block until the task ends, a user message is queued, the time is up or the call is aborted. */
	const waitForTask = async (tasks: BackgroundTasks, id: string, seconds: number, ctx: ExtensionContext, signal?: AbortSignal) => {
		const task = tasks.get(id);
		const settled = tasks.settled(id).then(() => "ended" as const);
		if (task.status !== "running") return await settled;
		const timers = new Set<unknown>();
		const later = (callback: () => void, delay: number) => {
			const handle = clock.setTimeout(() => { timers.delete(handle); callback(); }, delay);
			timers.add(handle);
		};
		const { promise, resolve, reject } = Promise.withResolvers<"message" | "elapsed">();
		const onAbort = () => reject(new Error("Wait aborted; the task keeps running"));
		const checkQueue = (left: number) => {
			if (ctx.hasPendingMessages()) resolve("message");
			else if (left > 0) later(() => checkQueue(left - 1), STEER_CHECK_MS);
			else steering = 0; // Another extension handled the input, so no message will arrive.
		};
		const onSteer = () => checkQueue(STEER_CHECKS);
		signal?.addEventListener("abort", onAbort, { once: true });
		steerListeners.add(onSteer);
		later(() => resolve("elapsed"), seconds * 1000);
		if (steering > 0) onSteer();
		try { return await Promise.race([settled, promise]); }
		finally {
			for (const handle of timers) clock.clearTimeout(handle);
			steerListeners.delete(onSteer);
			signal?.removeEventListener("abort", onAbort);
		}
	};
	const perform = async (params: Params, ctx: ExtensionContext | undefined, signal?: AbortSignal) => {
		validate(params);
		if (!manager || !ctx) throw new Error("Background tasks session is not ready");
		if (params.action === "start") {
			const task = manager.start({ command: params.command!, description: params.description, cwd: params.cwd, timeout: params.timeout }, ctx.cwd ?? process.cwd());
			return {
				text: `Started ${formatTask(task)}\n${startNotice}`,
				data: { action: params.action, task }, details: { action: params.action, task }, isError: false,
			};
		}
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
		let waited = "";
		if (params.action === "wait") {
			const seconds = Math.min(params.timeout ?? WAIT_MAX_SECONDS, WAIT_MAX_SECONDS);
			const reason = await waitForTask(manager, id, seconds, ctx, signal);
			if (reason === "message") waited = "Wait stopped because the user sent a message. Reply to it in text before you call wait again. The task keeps running.\n";
			if (reason === "elapsed") waited = `Still running after waiting ${duration(seconds)}. If nothing independent is left, end the turn; completion will resume you automatically.\n`;
		}
		const { text, output, truncated, truncation, ...task } = manager.outputForModel(id);
		const capturedText = task.capture_complete ? text : text.replace("Full output:", "Captured output:");
		return {
			text: `${waited}${formatTask(task)}\n[Untrusted shell output${task.status === "running" ? "; running snapshot" : ""}]\n${capturedText}\nCaptured log: ${task.log_path}${task.capture_complete ? "" : "\nCapture incomplete (task still running or output was lost)."}`,
			data: { action: params.action, task, output, truncated, full_output_path: task.log_path },
			details: { action: params.action, task, truncation },
			isError: ["failed", "timed_out", "output_limit"].includes(task.status),
		};
	};

	pi.registerTool({
		name: "background_task", label: "Background task",
		exposure: "model-only",
		description: "Use for finite commands expected to exceed 30 seconds (for example, full builds or test suites) or long one-shot waits; use bash for quick commands. Runs up to two concurrent tasks with automatic completion notifications. Tasks and logs are session-scoped and do not survive reload or exit.",
		promptSnippet: "Run long-running shell commands or one-shot waits without blocking",
		promptGuidelines: [waitGuideline],
		parameters: Parameters, outputSchema: OutputSchema,
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
		async execute(_id, params, signal, _onUpdate, ctx) {
			try {
				if (signal?.aborted) throw new Error("Tool call aborted before task acceptance");
				const result = await perform(params, ctx ?? context, signal);
				// A terminal result was consumed by the model.
				// User panel inspections and running snapshots do not acknowledge completion.
				if ((params.action === "wait" || params.action === "output") && "task" in result.data && result.data.task.status !== "running") {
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
