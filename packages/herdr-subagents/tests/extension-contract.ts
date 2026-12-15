import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container } from "@earendil-works/pi-tui";
import { registerHerdrSubagents } from "../extensions/herdr-subagents.ts";

function harness(execute: (...args: any[]) => Promise<any>, executeControl?: (...args: any[]) => Promise<any>) {
	const handlers = new Map<string, (...args: any[]) => any>();
	const commands: string[] = [];
	let tool: Record<string, any> | undefined;
	let controlTool: Record<string, any> | undefined;
	let terminalInput: ((data: string) => { consume?: boolean } | undefined) | undefined;
	let renderedLines: string[] = [];
	const editor = { kind: "editor" };
	const focused = Promise.withResolvers<string>();
	const messages: unknown[] = [];
	const ui = {
		setWidget(_id: string, widget: unknown) {
			if (typeof widget === "function") (widget as (tui: unknown) => unknown)({ focusedComponent: editor });
		},
		onTerminalInput(callback: typeof terminalInput) { terminalInput = callback; return () => { terminalInput = undefined; }; },
		getEditorText() { return ""; },
		notify() {},
	};
	registerHerdrSubagents({
		on(name: string, handler: (...args: any[]) => any) {
			const previous: any = handlers.get(name);
			const list = previous?.handlers ?? [];
			list.push(handler);
			const invokeSync = (...args: any[]) => {
				const values = list.map((registered) => registered(...args));
				const select = (resolved: any[]) => resolved.findLast((value) => value !== undefined);
				return values.some((value) => value && typeof value.then === "function")
					? Promise.all(values).then(select)
					: select(values);
			};
			const invokeSerial = async (...args: any[]) => {
				let selected;
				for (const registered of list) {
					const value = await registered(...args);
					if (value !== undefined) selected = value;
				}
				return selected;
			};
			const combined: any = name === "session_start" || name === "session_shutdown" ? invokeSerial : invokeSync;
			combined.handlers = list;
			handlers.set(name, combined);
		},
		registerTool(definition: Record<string, any>) {
			if (definition.name === "herdr_subagents") tool = definition;
			if (definition.name === "herdr_subagents_control") controlTool = definition;
		},
		registerCommand(name: string) { commands.push(name); },
		events: { emit() {} },
		sendMessage(message: unknown) { messages.push(message); },
	} as never, {
		herdr: { async focusPane(paneId: string) { focused.resolve(paneId); } } as never,
		execute: execute as never,
		...(executeControl ? { executeControl: executeControl as never } : {}),
		isEditor: (value) => value === editor,
		createFleetWidget(lines) { renderedLines = lines; return new Container(); },
	});
	return {
		handlers, commands, focused, messages, ui,
		get tool() { return tool; },
		get controlTool() { return controlTool; },
		get terminalInput() { return terminalInput; },
		get renderedLines() { return renderedLines; },
	};
}

async function verifyCancelConsumption() {
	const cwd = mkdtempSync(join(tmpdir(), "herdr-cancel-contract-"));
	let runId;
	const batch = async (_params, signal, onUpdate, _ctx, dependencies) => {
		runId = dependencies.runId;
		onUpdate?.({ content: [{ type: "text", text: "accepted" }], details: {
			runId, label: "cancel-race", status: "starting", summary: "starting", tasks: [], activity: [],
			documents: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		} });
		await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
		return { content: [{ type: "text", text: "authoritative report won" }], details: {
			runId, label: "cancel-race", status: "completed", summary: "reported", documents: [],
			tasks: [{ index: 0, name: "review", status: "completed", summary: "reported", documents: [] }],
			activity: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		} };
	};
	const instance = harness(batch);
	const context = {
		cwd, mode: "rpc", ui: instance.ui, isIdle: () => false,
		sessionManager: { getSessionId: () => "cancel-contract-session" },
	};
	try {
		await instance.handlers.get("session_start")?.({}, context);
		const started = await instance.tool?.execute("background", {
			background: true,
			tasks: [{ name: "review", prompt: "review", agent: "explorer" }],
		}, undefined, undefined, { cwd, ui: instance.ui });
		runId = started.details.runId;
		const cancelled = await instance.controlTool?.execute("cancel", { action: "cancel", runId }, undefined, undefined, { cwd, ui: instance.ui });
		assert.equal(cancelled.details.cancelled, false, "the control result must not claim cancellation when an authoritative report wins");
		assert.equal(cancelled.details.settledStatus, "completed", "an authoritative report must win the cancellation race");
		assert.match(cancelled.details.settledResult.content[0].text, /authoritative report won/);
		assert.match(cancelled.content[0].text, /settled as completed before cancellation/);
		assert.match(cancelled.content[0].text, /authoritative report won/);
		assert.equal(instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context), undefined, "explicit cancel consumes the automatic completion");
	} finally {
		await instance.handlers.get("session_shutdown")?.({}, context);
		rmSync(cwd, { recursive: true, force: true });
	}
}

async function verifyPublicUiWiring() {
	const cwd = mkdtempSync(join(tmpdir(), "herdr-extension-contract-"));
	const started = Promise.withResolvers();
	const finish = Promise.withResolvers();
	let foreground: Promise<any> | undefined;
	let instance: ReturnType<typeof harness> | undefined;
	try {
		const failed = { index: 0, name: "first", status: "failed", summary: "failed", documents: [], paneId: "w1:p1" };
		const completed = { index: 1, name: "second", status: "completed", summary: "finished", documents: [], paneId: "w1:p2" };
		instance = harness(async (_params, _signal, onUpdate) => {
			onUpdate?.({ content: [{ type: "text", text: "one task still running" }], details: {
				runId: "foreground", label: "reviews", status: "running", summary: "working", tasks: [failed],
				activity: [failed, { ...completed, status: "running" }],
			} });
			started.resolve();
			await finish.promise;
			return { content: [{ type: "text", text: "all tasks settled" }], details: {
				runId: "foreground", label: "reviews", status: "partial", summary: "all tasks settled", documents: [],
				tasks: [failed, completed], activity: [failed, completed], effectiveConcurrency: 2, requestedConcurrency: 2,
			}, isError: true };
		});
		await instance.handlers.get("session_start")?.({}, {
			cwd, mode: "tui", ui: instance.ui, isIdle: () => true, sessionManager: { getSessionId: () => "contract-session" },
		});
		assert.ok(instance.tool && instance.controlTool);
		let returned = false;
		foreground = instance.tool.execute("foreground", { concurrency: 2, tasks: [
			{ name: "first", prompt: "fail", agent: "explorer" },
			{ name: "second", prompt: "finish", agent: "explorer" },
		] }, undefined, undefined, { cwd, ui: instance.ui }).then((result: any) => { returned = true; return result; });
		await started.promise;
		assert.equal(returned, false, "a failed task must not detach its running sibling");
		assert.ok(instance.renderedLines.some((line) => line.includes("second") && line.includes("running")));
		assert.equal(instance.terminalInput?.("\u001b[B")?.consume, true);
		assert.equal(instance.terminalInput?.("\u001b[B")?.consume, true);
		assert.equal(instance.terminalInput?.("\r")?.consume, true);
		assert.equal(await instance.focused.promise, "w1:p2");
		assert.notEqual(instance.terminalInput?.("x")?.consume, true);
		finish.resolve();
		const result = await foreground;
		assert.equal(result.details.status, "partial");
		assert.deepEqual(result.details.tasks.map((task: any) => task.status), ["failed", "completed"]);
		assert.equal(result.details.earlyReturn, undefined);
		assert.equal(result.details.background, undefined);
		assert.equal(instance.messages.length, 0, "foreground results must not also send a background follow-up");
		const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
		assert.match(instance.tool.renderResult(result, { isPartial: false }, theme).render(100).join("\n"), /partial/);
		// Historical blocked status remains renderable, but respond/resume is retired.
		const blocked = instance.tool.renderResult({ content: [], details: {
			label: "historical", status: "blocked", effectiveConcurrency: 1,
			tasks: [{ name: "old task", status: "blocked", summary: "Need input." }],
		} }, { isPartial: false }, theme).render(100).join("\n");
		assert.match(blocked, /blocked/);
		assert.doesNotMatch(blocked, /failed/);
	} finally {
		finish.resolve();
		try { await foreground; }
		finally {
			await instance?.handlers.get("session_shutdown")?.({}, { cwd, ui: instance.ui });
			rmSync(cwd, { recursive: true, force: true });
		}
	}
}

async function verifyBackgroundWiring() {
	const cwd = mkdtempSync(join(tmpdir(), "herdr-background-contract-"));
	const started = Promise.withResolvers<void>();
	const waiting = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let childSignal: AbortSignal | undefined;
	let parentUpdates = 0;
	const instance = harness(async (_params, signal, onUpdate) => {
		childSignal = signal;
		onUpdate?.({ content: [{ type: "text", text: "accepted" }], details: {
			runId: "background", label: "background", status: "starting", summary: "starting", tasks: [],
			activity: [], documents: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		} });
		started.resolve();
		await waiting.promise;
		for (const runtimeUpdatedAt of ["2026-01-01T00:00:00.000Z", "2026-01-01T00:00:01.000Z"]) {
			onUpdate?.({ content: [{ type: "text", text: "waiting" }], details: {
				runId: "background", label: "background", status: "running", summary: "waiting", tasks: [],
				activity: [{
					index: 0, name: "review", agent: "explorer", status: "running", runtimeState: "waiting_interaction",
					runtimeDiagnostic: "Provider needs correction", runtimeUpdatedAt, currentAttemptId: "attempt-1",
				}],
				documents: [], effectiveConcurrency: 1, requestedConcurrency: 1,
			} });
		}
		await finish.promise;
		return { content: [{ type: "text", text: "complete" }], details: {
			runId: "background", label: "background", status: "failed", summary: `failed ${"x".repeat(20_000)}`, documents: [],
			tasks: [{ index: 0, name: "review", status: "failed", summary: "review failed.", error: "Model not found: fixture/model", documents: [] }],
			activity: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		}, isError: true };
	});
	const context = {
		cwd, mode: "rpc", ui: instance.ui, isIdle: () => false,
		sessionManager: { getSessionId: () => "background-contract-session" },
	};
	try {
		await instance.handlers.get("session_start")?.({}, context);
		const toolController = new AbortController();
		const result = await instance.tool?.execute("background", {
			background: true,
			tasks: [{ name: "review", prompt: "review", agent: "explorer" }],
		}, toolController.signal, () => { parentUpdates++; }, { cwd, ui: instance.ui });
		await started.promise;
		const updatesAtDetach = parentUpdates;
		assert.equal(result.details.background, true);
		assert.equal(result.details.status, "running");
		toolController.abort(new Error("parent moved on"));
		assert.equal(childSignal?.aborted, false, "accepted background work must detach from the initiating tool signal");
		const overlapping = await instance.tool?.execute("overlap", {
			background: true,
			tasks: [{ name: "other", prompt: "other", agent: "explorer" }],
		}, undefined, undefined, { cwd, ui: instance.ui });
		assert.equal(overlapping.isError, true);
		assert.equal(overlapping.details.activeRunId, result.details.runId);
		waiting.resolve();
		for (let index = 0; index < 8; index += 1) await Promise.resolve();
		const waitingBoundary = instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context);
		assert.equal(waitingBoundary.entries[0].customType, "herdr-subagents-waiting");
		assert.match(waitingBoundary.entries[0].content, /Provider needs correction/);
		assert.equal(instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context), undefined, "one attempt sends one waiting notice");
		finish.resolve();
		for (let index = 0; index < 8; index += 1) await Promise.resolve();
		assert.equal(parentUpdates, updatesAtDetach, "detached background work must not update a completed tool call");
		const boundary = instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context);
		assert.equal(boundary.entries[0].customType, "herdr-subagents-run");
		assert.match(boundary.entries[0].content, /background.*failed/);
		assert.match(boundary.entries[0].content, /Model not found: fixture\/model/);
		assert.ok(Buffer.byteLength(boundary.entries[0].content, "utf8") <= 12 * 1024);
		assert.match(boundary.entries[0].content, /Output was truncated/);
		assert.equal(instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context), undefined, "terminal delivery is exactly once");
		const writer = await instance.tool?.execute("writer", {
			background: true,
			tasks: [{ name: "write", prompt: "write", agent: "worker" }],
		}, undefined, undefined, { cwd, ui: instance.ui });
		assert.equal(writer.isError, true);
		assert.match(writer.content[0].text, /read-only Personas/);
	} finally {
		waiting.resolve();
		finish.resolve();
		await instance.handlers.get("session_shutdown")?.({}, context);
		rmSync(cwd, { recursive: true, force: true });
	}
}

async function verifyAcceptedFailureDelivery() {
	const cwd = mkdtempSync(join(tmpdir(), "herdr-background-failure-"));
	const instance = harness(async (_params, _signal, onUpdate, _ctx, dependencies) => {
		onUpdate?.({ content: [{ type: "text", text: "accepted" }], details: {
			runId: dependencies.runId, label: "failure", status: "starting", summary: "starting", tasks: [],
			activity: [], documents: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		} });
		await Promise.resolve();
		throw new Error("accepted execution crashed");
	});
	const context = {
		cwd, mode: "rpc", ui: instance.ui, isIdle: () => false,
		sessionManager: { getSessionId: () => "background-failure-session" },
	};
	try {
		await instance.handlers.get("session_start")?.({}, context);
		const result = await instance.tool?.execute("background-failure", {
			background: true,
			tasks: [{ name: "review", prompt: "review", agent: "explorer" }],
		}, undefined, undefined, { cwd, ui: instance.ui });
		assert.equal(result.details.status, "running");
		for (let index = 0; index < 8; index += 1) await Promise.resolve();
		const boundary = instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context);
		assert.equal(boundary.entries[0].customType, "herdr-subagents-run");
		assert.match(boundary.entries[0].content, /failed: accepted execution crashed/);
	} finally {
		await instance.handlers.get("session_shutdown")?.({}, context);
		rmSync(cwd, { recursive: true, force: true });
	}
}

async function verifyAbortBeforeAcceptance() {
	const cwd = mkdtempSync(join(tmpdir(), "herdr-background-preaccept-abort-"));
	const continueStart = Promise.withResolvers<void>();
	const instance = harness(async (_params, _signal, onUpdate, _ctx, dependencies) => {
		await continueStart.promise;
		onUpdate?.({ content: [{ type: "text", text: "late start" }], details: {
			runId: dependencies.runId, label: "abort", status: "starting", summary: "starting", tasks: [],
			activity: [], documents: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		} });
		return { content: [{ type: "text", text: "cancelled before acceptance" }], details: {
			runId: dependencies.runId, label: "abort", status: "cancelled", summary: "cancelled", tasks: [],
			activity: [], documents: [], effectiveConcurrency: 1, requestedConcurrency: 1,
		}, isError: true };
	});
	const context = {
		cwd, mode: "rpc", ui: instance.ui, isIdle: () => false,
		sessionManager: { getSessionId: () => "preaccept-abort-session" },
	};
	try {
		await instance.handlers.get("session_start")?.({}, context);
		const controller = new AbortController();
		const resultPromise = instance.tool?.execute("preaccept-abort", {
			background: true,
			tasks: [{ name: "review", prompt: "review", agent: "explorer" }],
		}, controller.signal, undefined, { cwd, ui: instance.ui });
		controller.abort(new Error("cancel before durable acceptance"));
		continueStart.resolve();
		const result = await resultPromise;
		assert.equal(result.details.status, "cancelled");
		assert.equal(result.details.background, undefined);
		assert.equal(instance.handlers.get("turn_end")?.({ entries: [], outcome: "completed" }, context), undefined, "a run aborted before acceptance must not enqueue completion delivery");
	} finally {
		continueStart.resolve();
		await instance.handlers.get("session_shutdown")?.({}, context);
		rmSync(cwd, { recursive: true, force: true });
	}
}

const environmentKeys = ["HERDR_ENV", "HERDR_WORKSPACE_ID", "PI_HERDR_SUBAGENTS_CHILD"] as const;
const originalEnvironment = environmentKeys.map((key) => [key, process.env[key]] as const);
try {
	delete process.env.HERDR_ENV;
	delete process.env.HERDR_WORKSPACE_ID;
	delete process.env.PI_HERDR_SUBAGENTS_CHILD;
	const unreachable = async () => { throw new Error("unreachable"); };
	function assertNotRegistered() {
		const instance = harness(unreachable);
		assert.equal(instance.tool, undefined);
		assert.equal(instance.controlTool, undefined);
		assert.equal(instance.commands.length, 0);
		assert.equal(instance.handlers.size, 0);
	}
	assertNotRegistered();
	process.env.HERDR_ENV = "1";
	assertNotRegistered();
	process.env.HERDR_ENV = "0";
	process.env.HERDR_WORKSPACE_ID = "w1";
	assertNotRegistered();
	process.env.HERDR_ENV = "1";
	process.env.PI_HERDR_SUBAGENTS_CHILD = "1";
	assertNotRegistered();
	delete process.env.PI_HERDR_SUBAGENTS_CHILD;
	const inside = harness(unreachable);
	assert.ok(inside.tool && inside.controlTool);
	assert.ok(inside.commands.includes("herdr-subagents"));
	assert.ok(inside.handlers.has("session_start") && inside.handlers.has("session_shutdown"));
	const schema = inside.tool.parameters;
	assert.equal(schema.type, "object");
	assert.equal(schema.anyOf, undefined);
	assert.equal(schema.oneOf, undefined);
	assert.deepEqual(Object.keys(schema.properties).sort(), ["background", "concurrency", "label", "tasks"]);
	assert.ok(schema.required.includes("tasks"));
	for (const property of Object.values(schema.properties) as any[]) assert.ok(property.description);
	for (const name of ["name", "prompt", "agent", "model", "thinking"]) assert.ok(schema.properties.tasks.items.properties[name].description);
	assert.deepEqual(schema.properties.tasks.items.required, ["name", "prompt", "agent"], "model and thinking are independently optional");
	assert.match(schema.properties.tasks.items.properties.prompt.description, /subject, goal, source of truth/);
	assert.equal(schema.properties.tasks.items.properties.model.description, "User-requested model override as provider/id; otherwise omit.");
	assert.equal(schema.properties.tasks.items.properties.thinking.description, "User-requested thinking-level override; otherwise omit.");
	assert.deepEqual(schema.properties.tasks.items.properties.thinking.enum, ["off", "minimal", "low", "medium", "high", "xhigh", "max"], "thinking exposes the accepted levels in the schema");
	assert.match(inside.tool.description, /One run may be active per session/);
	assert.match(inside.tool.description, /worker for foreground file changes/);
	assert.match(inside.tool.description, /serial execution and read-only parallelism/);
	assert.equal(schema.properties.concurrency.description, "Maximum active Agents. Values above 1 require read-only Personas.");
	assert.equal(schema.properties.background.description, "Return after durable acceptance; completion is delivered automatically. Only Personas declared read-only are accepted.");
	assert.deepEqual(inside.tool.prepareArguments({ prompt: "inspect", agent: "explorer", label: "probe" }), {
		tasks: [{ name: "probe", prompt: "inspect", agent: "explorer" }], label: "probe",
	});
	assert.deepEqual(inside.tool.prepareArguments({ prompt: "inspect", agent: "explorer", background: true }), {
		tasks: [{ name: "task", prompt: "inspect", agent: "explorer" }], background: true,
	});
	for (const overrides of [{ model: "provider/model" }, { thinking: "high" }, { model: "provider/model", thinking: "off" }]) {
		assert.deepEqual(inside.tool.prepareArguments({ prompt: "inspect", agent: "explorer", ...overrides }), {
			tasks: [{ name: "task", prompt: "inspect", agent: "explorer", ...overrides }],
		});
		const batch = { tasks: [{ name: "inspect", prompt: "inspect", agent: "explorer", ...overrides }] };
		assert.equal(inside.tool.prepareArguments(batch), batch);
	}
	const controlSchema = inside.controlTool.parameters;
	assert.deepEqual(Object.keys(controlSchema.properties).sort(), ["action", "cursor", "limit", "runId"]);
	assert.equal(controlSchema.properties.limit.minimum, 1);
	assert.equal(controlSchema.properties.limit.maximum, 50);
	assert.ok(controlSchema.required.includes("action"));
	for (const property of Object.values(controlSchema.properties) as any[]) assert.ok(property.description);
	const actions = controlSchema.properties.action.enum ?? controlSchema.properties.action.anyOf.map((entry: any) => entry.const);
	assert.deepEqual(actions, ["list", "status", "history", "cancel", "cleanup"]);
	await verifyPublicUiWiring();
	await verifyBackgroundWiring();
	await verifyAcceptedFailureDelivery();
	await verifyAbortBeforeAcceptance();
	await verifyCancelConsumption();
} finally {
	for (const [key, value] of originalEnvironment) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
}

export default function (_pi: ExtensionAPI) {
	console.log("PASS Herdr extension registration, schema and foreground UI contracts");
}
