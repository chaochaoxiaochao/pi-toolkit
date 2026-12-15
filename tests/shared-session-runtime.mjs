import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerBackgroundTasks from "../packages/background-tasks/extensions/background-tasks.ts";
import { registerHerdrSubagents } from "../packages/herdr-subagents/extensions/herdr-subagents.ts";
import { SESSION_JOB_BROKER_SYMBOL } from "../common/toolkit-core/src/session-jobs/index.ts";

const originalEnvironment = {
	HERDR_ENV: process.env.HERDR_ENV,
	HERDR_WORKSPACE_ID: process.env.HERDR_WORKSPACE_ID,
	PI_HERDR_SUBAGENTS_CHILD: process.env.PI_HERDR_SUBAGENTS_CHILD,
};
process.env.HERDR_ENV = "1";
process.env.HERDR_WORKSPACE_ID = "shared-session-runtime";
delete process.env.PI_HERDR_SUBAGENTS_CHILD;
delete globalThis[SESSION_JOB_BROKER_SYMBOL];

const cwd = mkdtempSync(join(tmpdir(), "pi-shared-session-runtime-"));
const handlers = new Map();
const tools = new Map();
const messages = [];
const pi = {
	on(name, handler) {
		const list = handlers.get(name) ?? [];
		list.push(handler);
		handlers.set(name, list);
		return () => {};
	},
	registerTool(tool) {
		assert.equal(tools.has(tool.name), false, `tool '${tool.name}' registered twice`);
		tools.set(tool.name, tool);
	},
	registerCommand() {},
	registerShortcut() {},
	events: { emit() {} },
	sendMessage(message, options) { messages.push({ message, options }); },
};
const herdr = {
	async closeTab() {},
	async focusPane() {},
	async paneExists() { return false; },
};
let holdShell = false;
const operations = {
	async exec(_command, _cwd, options) {
		if (holdShell) {
			await new Promise((resolve) => options.signal.addEventListener("abort", resolve, { once: true }));
			throw options.signal.reason;
		}
		return { exitCode: 0 };
	},
};
const execute = async (_params, _signal, onUpdate, _ctx, dependencies) => {
	onUpdate?.({
		content: [{ type: "text", text: "accepted" }],
		details: {
			runId: dependencies.runId,
			label: "shared",
			status: "starting",
			summary: "starting",
			tasks: [],
			activity: [],
			documents: [],
			effectiveConcurrency: 1,
			requestedConcurrency: 1,
		},
	});
	return {
		content: [{ type: "text", text: "completed" }],
		details: {
			runId: dependencies.runId,
			label: "shared",
			status: "completed",
			summary: "completed",
			tasks: [{ index: 0, name: "review", status: "completed", summary: "done", documents: [] }],
			activity: [],
			documents: [],
			effectiveConcurrency: 1,
			requestedConcurrency: 1,
		},
	};
};

try {
	registerHerdrSubagents(pi, { herdr, execute, configurationCwd: cwd });
	registerBackgroundTasks(pi, { operations });
	const sessionManager = { getSessionId: () => "shared-session" };
	const ctx = {
		cwd,
		mode: "rpc",
		hasUI: false,
		isIdle: () => false,
		sessionManager,
		ui: { notify() {}, setStatus() {}, setWidget() {}, setFooter() {} },
	};
	const emit = async (name, event = {}) => {
		const results = [];
		for (const handler of handlers.get(name) ?? []) results.push(await handler(event, ctx));
		return results;
	};
	await emit("session_start");
	assert.deepEqual([...tools.keys()].filter((name) => name === "background_task" || name.startsWith("herdr_subagents")).sort(), ["background_task", "herdr_subagents", "herdr_subagents_control"]);
	await tools.get("background_task").execute("shell", { action: "start", command: "true" }, undefined, undefined, ctx);
	await tools.get("herdr_subagents").execute("herdr", {
		background: true,
		tasks: [{ name: "review", prompt: "review", agent: "explorer" }],
	}, undefined, undefined, ctx);
	for (let index = 0; index < 8; index++) await Promise.resolve();
	const broker = globalThis[SESSION_JOB_BROKER_SYMBOL];
	assert.equal(broker.sessions.size, 1, "both adapters must share one active session runtime");
	const runtime = [...broker.sessions.values()][0].runtime;
	assert.deepEqual(new Set(runtime.list().map((job) => job.kind)), new Set(["shell", "herdr"]));
	const firstBoundary = (await emit("turn_end", { outcome: "completed", entries: [] })).filter(Boolean);
	assert.equal(firstBoundary.length, 1, "one boundary owner must drain the shared delivery inbox once");
	const secondBoundary = (await emit("turn_end", { outcome: "completed", entries: [] })).filter(Boolean);
	assert.equal(secondBoundary.length, 1, "the second completion group must remain for the next boundary");
	assert.equal(messages.length, 0, "busy-session completions must stay on boundary delivery");
	await emit("session_shutdown");
	assert.equal(broker.sessions.size, 0);
	holdShell = true;
	await emit("session_start");
	await tools.get("background_task").execute("shutdown-shell", { action: "start", command: "pending" }, undefined, undefined, ctx);
	await emit("session_shutdown");
	assert.equal(messages.length, 0, "active-job shutdown must not deliver a completion turn");
	assert.equal(broker.sessions.size, 0);
	console.log("PASS Background Tasks and Herdr share one session Job Runtime and one boundary owner");
} finally {
	rmSync(cwd, { recursive: true, force: true });
	delete globalThis[SESSION_JOB_BROKER_SYMBOL];
	for (const [key, value] of Object.entries(originalEnvironment)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
}
