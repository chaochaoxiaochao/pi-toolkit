import assert from "node:assert/strict";
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { test } from "node:test";
import { KeybindingsManager, TUI_KEYBINDINGS, visibleWidth } from "@earendil-works/pi-tui";
import { createBashToolDefinition, FooterComponent } from "@earendil-works/pi-coding-agent";
import register from "../extensions/background-tasks.ts";
import { fixture, flush } from "./helpers.mjs";

const keys = new KeybindingsManager(TUI_KEYBINDINGS);

function harness(mode = "tui", hasUI = true, dependencies = {}) {
	const f = fixture();
	const handlers = new Map();
	const commands = new Map();
	const shortcuts = new Map();
	let panel, footer;
	const messages = [];
	const notices = [];
	const widgets = new Map([["scheduler", { render: () => ["Scheduler"] }], ["herdr-subagents", { render: () => ["Fleet"] }]]);
	const statuses = new Map();
	const idleChecks = [];
	let renders = 0, footerChanges = 0, idle = true, failSend = false, queued = false;
	const tools = new Map();
	const theme = { fg: (_color, text) => text, bold: (text) => text };
	const native = Object.assign(Object.create(FooterComponent.prototype), {
		render: (width) => ["fixture/path (main)", "↑42k fixture-model", ...(
			statuses.size ? [[...statuses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text).join(" ")] : []
		)].map((line) => line.slice(0, width)),
		invalidate() {},
	});
	const container = { children: [native] };
	const tui = { children: [container], requestRender() { renders++; } };
	const ctx = {
		cwd: f.root, mode, hasUI, isIdle: () => { idleChecks.push(f.clock.now()); return idle; },
		hasPendingMessages: () => queued,
		sessionManager: { getSessionId: () => "background-task-fixture", getSessionFile: () => undefined },
		ui: {
			setWidget(key, factory) {
				if (!factory) { widgets.delete(key); return; }
				widgets.set(key, factory(tui, theme));
			},
			setFooter(factory) {
				footer?.dispose?.();
				footer = undefined;
				container.children = [];
				if (factory) footer = factory(tui, theme, { getExtensionStatuses: () => statuses });
				container.children = [footer ?? native];
				footerChanges++;
				tui.requestRender();
			},
			custom(factory) {
				return new Promise((resolve) => {
					panel = factory({ requestRender() { renders++; } }, theme, keys, () => { panel?.dispose(); panel = undefined; resolve(); });
				});
			},
			setStatus(key, value) { if (value === undefined) statuses.delete(key); else statuses.set(key, value); },
			notify(message, level) { notices.push({ message, level }); },
		},
	};
	const pi = {
		on(name, handler) {
			const previous = handlers.get(name);
			const list = previous?.handlers ? previous.handlers : [];
			list.push(handler);
			const invokeSync = (...args) => {
				const values = list.map((registered) => registered(...args));
				const select = (resolved) => resolved.findLast((value) => value !== undefined);
				return values.some((value) => value && typeof value.then === "function")
					? Promise.all(values).then(select)
					: select(values);
			};
			const invokeSerial = async (...args) => {
				let selected;
				for (const registered of list) {
					const value = await registered(...args);
					if (value !== undefined) selected = value;
				}
				return selected;
			};
			const combined = name === "session_start" || name === "session_shutdown" ? invokeSerial : invokeSync;
			combined.handlers = list;
			handlers.set(name, combined);
		},
		registerTool(value) { tools.set(value.name, value); },
		registerShortcut(name, value) { shortcuts.set(name, value); },
		registerCommand(name, value) { commands.set(name, value); },
		sendMessage(message, options) {
			if (failSend) { failSend = false; throw new Error("Fixture delivery rejected"); }
			messages.push({ message, options });
		},
	};
	register(pi, { operations: f.operations, clock: f.clock, logRoot: f.root, ...dependencies });
	return {
		...f, handlers, commands, shortcuts, messages, notices, widgets, statuses, idleChecks, ctx, tui, native,
		setIdle(value) { idle = value; },
		setQueued(value) { queued = value; },
		failNextSend() { failSend = true; },
		get panel() { return panel; },
		get footer() { return footer; },
		get footerChanges() { return footerChanges; },
		open() { void shortcuts.get("alt+j").handler(ctx); },
		backgroundForeground() { return shortcuts.get("alt+g").handler(ctx); },
		get tool() { return tools.get("background_task"); },
		get bash() { return tools.get("bash"); },
		startBg(id, params, signal, onUpdate, callCtx) {
			return tools.get("bash").execute(id, { ...params, run_in_background: true }, signal, onUpdate, callCtx ?? ctx);
		},
		get renders() { return renders; },
		async close() {
			const closing = handlers.get("session_shutdown")({}, ctx);
			for (const call of f.calls) call.resolve();
			await closing;
			await f.close();
		},
	};
}

test("completions during a synchronous tool are merged before the next model request", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		for (const command of ["first", "second"]) await h.startBg(command, { command });
		h.calls[0].resolve(1);
		h.calls[1].resolve(2);
		await flush();
		assert.equal(h.messages.length, 0, "busy completions must not enter an irrevocable host queue");
		assert.match(h.footer.render(140).join("\n"), /done/);
		const existing = { type: "custom", customType: "other-extension", data: { preserved: true } };
		const boundary = h.handlers.get("turn_end")({ entries: [existing], continue: true, outcome: "completed" }, h.ctx);
		assert.equal(boundary.continue, true);
		assert.equal(boundary.entries.length, 2);
		assert.deepEqual(boundary.entries[0], existing);
		assert.equal(boundary.entries[1].details.tasks.length, 2);
		assert.match(boundary.entries[1].content, /Ended at: 1970-01-01T00:00:01.000Z/);
		assert.equal(h.handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, h.ctx), undefined);
	} finally { await h.close(); }
});

test("completion sends only status and log location with progressive-inspection guidance", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		const task = (await h.startBg("start", { command: "build" })).structuredContent.task;
		h.calls[0].onData(Buffer.from("BUILD RESULT: done\n"));
		h.calls[0].resolve();
		await flush();
		const message = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx).entries[0];
		assert.doesNotMatch(message.content, /BUILD RESULT: done|Untrusted shell output/);
		assert.ok(message.content.includes(`Captured log: ${task.log_path}`));
		assert.match(message.content, /Inspect logs progressively as needed/);
		assert.match(message.content, /search for relevant terms or read bounded ranges/);
		assert.doesNotMatch(message.content, /do not repeatedly|Do not sleep|Inspect:/);
		const inspected = await h.tool.execute("inspect", { action: "output", id: task.id });
		assert.equal(inspected.structuredContent.output, "BUILD RESULT: done\n");
		assert.equal(h.handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, h.ctx), undefined);
	} finally { await h.close(); }
});

test("status-only completion batches stay bounded without reading or injecting large UTF-8 logs", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		const ids = [];
		const data = Buffer.from("🙂".repeat(3000));
		for (let i = 0; i < 10; i++) {
			const task = (await h.startBg(`start-${i}`, { command: `build-${i}`, description: "界".repeat(200) })).structuredContent.task;
			ids.push(task.id);
			h.calls[i].onData(data);
			h.calls[i].reject(new Error("错".repeat(500)));
			await flush();
		}
		const delivered = [];
		let batches = 0;
		for (;;) {
			const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
			if (!boundary) break;
			assert.ok(++batches <= ids.length, "every batch must make progress");
			const message = boundary.entries[0];
			assert.ok(Buffer.byteLength(message.content) <= 16384);
			assert.ok(!message.content.includes("\uFFFD"), "budget cuts must preserve UTF-8");
			assert.ok(!message.content.includes("🙂"), "captured log bodies must not enter notifications");
			assert.doesNotMatch(message.content, /Untrusted shell output|Output preview/);
			delivered.push(...message.details.tasks.map((task) => task.id));
		}
		assert.ok(batches > 1, "long metadata must split the pending batch");
		assert.deepEqual(delivered, ids);
		assert.equal(h.messages.length, 0);
		const inspected = await h.tool.execute("inspect", { action: "output", id: ids[0] });
		assert.equal(inspected.structuredContent.task.bytes, data.length);
		assert.equal(inspected.structuredContent.task.capture_complete, true);
	} finally { await h.close(); }
});

test("notification does not open missing logs; later explicit inspections report errors independently", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		const broken = (await h.startBg("broken", { command: "broken" })).structuredContent.task;
		const healthy = (await h.startBg("healthy", { command: "healthy" })).structuredContent.task;
		h.calls[0].onData(Buffer.from("unavailable log\n"));
		h.calls[1].onData(Buffer.from("healthy result\n"));
		h.calls[0].resolve(7);
		h.calls[1].resolve();
		await flush();
		unlinkSync(broken.log_path);
		const message = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx).entries[0];
		assert.deepEqual(message.details.tasks.map((task) => task.id), [broken.id, healthy.id]);
		assert.equal(message.details.tasks[0].status, "failed");
		assert.equal(message.details.tasks[0].capture_complete, true, "notification must not inspect the file or mutate capture state");
		assert.ok(message.content.includes(broken.log_path));
		assert.ok(message.content.includes(healthy.log_path));
		assert.doesNotMatch(message.content, /healthy result|unavailable log|Output unavailable/);
		const missing = await h.tool.execute("read-broken", { action: "output", id: broken.id });
		assert.equal(missing.isError, true);
		assert.match(missing.structuredContent.error, /Cannot read task log/);
		const present = await h.tool.execute("read-healthy", { action: "output", id: healthy.id });
		assert.equal(present.structuredContent.output, "healthy result\n");
		assert.equal(h.handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, h.ctx), undefined);
	} finally { await h.close(); }
});

test("a rejected idle delivery retains its result for the next safe boundary", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const task = (await h.startBg("start", { command: "build" })).structuredContent.task;
		h.calls[0].onData(Buffer.from("retained result\n"));
		h.calls[0].resolve();
		await flush();
		h.failNextSend();
		h.clock.advance(0);
		assert.equal(h.messages.length, 0);
		const message = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx).entries[0];
		assert.equal(message.details.tasks[0].id, task.id);
		assert.ok(message.content.includes(task.log_path));
		assert.doesNotMatch(message.content, /retained result/);
		assert.equal((await h.tool.execute("inspect", { action: "output", id: task.id })).structuredContent.output, "retained result\n");
		assert.equal(h.handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, h.ctx), undefined);
	} finally { await h.close(); }
});

test("timeout and empty-result notifications contain status and paths, not captured output", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		await h.startBg("slow", { command: "slow", timeout: 1 });
		h.calls[0].onData(Buffer.from("partial before deadline\n"));
		h.clock.advance(1000);
		h.calls[0].reject(new Error("aborted"));
		await flush();
		const timedOut = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx).entries[0];
		assert.equal(timedOut.details.tasks[0].status, "timed_out");
		assert.match(timedOut.content, /Runtime limit of 1 seconds reached/);
		assert.doesNotMatch(timedOut.content, /partial before deadline/);
		assert.ok(timedOut.content.includes(timedOut.details.tasks[0].log_path));
		assert.equal((await h.tool.execute("read-slow", { action: "output", id: timedOut.details.tasks[0].id })).structuredContent.output, "partial before deadline\n");
		await h.startBg("empty", { command: "empty" });
		h.calls[1].resolve();
		await flush();
		const empty = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx).entries[0];
		assert.ok(empty.content.includes(empty.details.tasks[0].log_path));
		assert.doesNotMatch(empty.content, /\(no output\)/);
		assert.equal((await h.tool.execute("read-empty", { action: "output", id: empty.details.tasks[0].id })).structuredContent.output, "");
		assert.doesNotMatch(empty.content, /For logs:|For more logs:/);
	} finally { await h.close(); }
});

test("a completion during manual compaction wakes after idle without another agent boundary", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		await h.startBg("start", { command: "first" });
		h.setIdle(false);
		h.calls[0].resolve();
		await flush();
		h.clock.advance(0);
		h.clock.advance(1000);
		assert.equal(h.messages.length, 0);
		h.setIdle(true); // Manual compaction succeeds, fails or is cancelled; none emits agent_settled.
		h.clock.advance(2000);
		assert.equal(h.messages.length, 1);
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("busy notification checks back off to 30 seconds without expiring unread results", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		await h.startBg("start", { command: "first" });
		h.calls[0].resolve();
		await flush();
		const started = h.clock.now();
		h.clock.advance(91000);
		assert.deepEqual(h.idleChecks.map((time) => time - started), [0, 1000, 3000, 7000, 15000, 31000, 61000, 91000]);
		assert.equal(h.messages.length, 0);
		assert.equal(h.clock.timers.size, 1);
		h.clock.advance(24 * 60 * 60 * 1000);
		assert.equal(h.messages.length, 0, "no timeout may silently drop the unread batch");
		assert.equal(h.clock.timers.size, 1);
		h.setIdle(true);
		const checks = h.idleChecks.length;
		h.clock.advance(29999);
		assert.equal(h.idleChecks.length, checks);
		h.clock.advance(1);
		assert.equal(h.messages.length, 1);
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("new completions share the backed-off timer, while tool boundaries deliver immediately and reset backoff", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		await h.startBg("start", { command: "first" });
		h.calls[0].resolve();
		await flush();
		h.clock.advance(61000);
		await h.startBg("second", { command: "second" });
		h.calls[1].resolve();
		await flush();
		assert.equal(h.clock.timers.size, 1);
		const checks = h.idleChecks.length;
		h.clock.advance(0);
		assert.equal(h.idleChecks.length, checks, "a new completion must not restart an active backoff");
		const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
		assert.equal(boundary.entries[0].details.tasks.length, 2);
		assert.equal(h.clock.timers.size, 0, "the boundary must not wait for the 30-second timer");
		await h.startBg("third", { command: "third" });
		h.calls[2].resolve();
		await flush();
		h.clock.advance(0);
		assert.equal(h.idleChecks.length, checks + 1, "a fresh batch starts with an immediate check");
		h.clock.advance(999);
		assert.equal(h.idleChecks.length, checks + 1);
		h.clock.advance(1);
		assert.equal(h.idleChecks.length, checks + 2, "a fresh batch retries after one second, not thirty");
	} finally { await h.close(); }
});

for (const action of ["agent_before_settle", "output", "aborted", "error", "session_shutdown"]) {
	test(`${action} clears a capped notification retry without stale wakes`, async () => {
		const h = harness("print", false);
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			h.setIdle(false);
			const task = (await h.startBg("start", { command: "first" })).structuredContent.task;
			h.calls[0].resolve();
			await flush();
			h.clock.advance(61000);
			assert.equal(h.clock.timers.size, 1);
			if (action === "output") {
				await h.tool.execute("read", { action, id: task.id });
			} else if (action === "session_shutdown") {
				await h.handlers.get(action)({}, h.ctx);
				await h.handlers.get("session_start")({}, h.ctx);
			} else {
				const event = { entries: [], outcome: action === "agent_before_settle" ? "completed" : action };
				const boundary = h.handlers.get("agent_before_settle")(event, h.ctx);
				if (action === "agent_before_settle") assert.equal(boundary.entries[0].details.tasks[0].id, task.id);
				else assert.equal(boundary, undefined);
			}
			assert.equal(h.clock.timers.size, 0);
			h.setIdle(true);
			const checks = h.idleChecks.length;
			h.clock.advance(24 * 60 * 60 * 1000);
			assert.equal(h.idleChecks.length, checks);
			assert.equal(h.messages.length, 0);
		} finally { await h.close(); }
	});
}

test("failed terminal log reads do not consume pending completion", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		const task = (await h.startBg("start", { command: "first" })).structuredContent.task;
		h.calls[0].resolve();
		await flush();
		unlinkSync(task.log_path);
		const result = await h.tool.execute("read", { action: "output", id: task.id });
		assert.equal(result.isError, true);
		assert.match(result.structuredContent.error, /Cannot read task log/);
		const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
		assert.equal(boundary.entries[0].details.tasks[0].id, task.id);
	} finally { await h.close(); }
});

test("terminal output consumed by the agent removes only that pending reminder", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);
		const a = (await h.startBg("a", { command: "first" })).structuredContent.task;
		const b = (await h.startBg("b", { command: "second" })).structuredContent.task;
		await h.tool.execute("running", { action: "output", id: b.id });
		h.calls[0].resolve(7);
		h.calls[1].resolve();
		await flush();
		await h.tool.execute("list", { action: "list" });
		h.open();
		h.panel.handleInput("\r");
		assert.match(h.panel.render(140).join("\n"), /Command:  second/);
		h.panel.handleInput("\x1b");
		await flush();
		const output = await h.tool.execute("read", { action: "output", id: a.id });
		assert.equal(output.isError, true, "a nonzero command is still a successful log read");
		const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
		assert.deepEqual(boundary.entries[0].details.tasks.map((task) => task.id), [b.id]);
		assert.equal(h.messages.length, 0, "panel inspection never adds a model message");
	} finally { await h.close(); }
});

test("idle completions coalesce, but a newly busy session receives them at its next boundary", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		for (const command of ["first", "second"]) await h.startBg(command, { command });
		h.calls[0].resolve();
		h.calls[1].resolve(1);
		await flush();
		assert.equal(h.messages.length, 0);
		h.setIdle(false);
		h.clock.advance(0);
		assert.equal(h.messages.length, 0, "idle wake must recheck state before sending");
		const boundary = h.handlers.get("agent_before_settle")({ entries: [], outcome: "completed" }, h.ctx);
		assert.equal(boundary.entries[0].details.tasks.length, 2);
		assert.equal(boundary.continue, true);
		assert.equal(h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx), undefined);
	} finally { await h.close(); }
});

test("idle wake batches current completions and a terminal read can remove the whole batch", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		for (const command of ["first", "second"]) await h.startBg(command, { command });
		h.calls[0].resolve();
		h.calls[1].resolve(1);
		await flush();
		h.clock.advance(0);
		assert.equal(h.messages.length, 1);
		assert.equal(h.messages[0].message.details.tasks.length, 2);
		const task = (await h.startBg("third", { command: "third" })).structuredContent.task;
		h.calls[2].resolve();
		await flush();
		await h.tool.execute("read", { action: "output", id: task.id });
		h.clock.advance(0);
		assert.equal(h.messages.length, 1);
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("running tasks never wake an idle parent before completion", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		await h.startBg("start", { command: "long", timeout: 7200 });
		h.calls[0].onData(Buffer.from("output"));
		h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
		h.clock.advance(115 * 60_000);
		assert.equal(h.messages.length, 0);
		h.calls[0].resolve();
		await flush();
		h.clock.advance(0);
		assert.deepEqual(h.messages.map(({ message }) => message.customType), ["background-task-finished"]);
	} finally { await h.close(); }
});

for (const outcome of ["aborted", "error"]) {
	test(`${outcome} boundaries do not force continuation or replay a scheduled idle wake`, async () => {
		const h = harness();
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			await h.startBg("start", { command: "first" });
			h.calls[0].resolve();
			await flush();
			h.setIdle(false);
			assert.equal(h.handlers.get("turn_end")({ entries: [], outcome }, h.ctx), undefined);
			assert.equal(h.handlers.get("agent_before_settle")({ entries: [], outcome }, h.ctx), undefined);
			h.handlers.get("agent_settled")({ aborted: outcome === "aborted" }, h.ctx);
			h.setIdle(true);
			h.clock.advance(0);
			assert.equal(h.messages.length, 0);
			if (outcome === "aborted") {
				const resumed = h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Continue" }, h.ctx);
				assert.equal(resumed.message.details.tasks.length, 1, "the next user prompt receives retained results");
				assert.equal(h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx), undefined);
				return;
			}
			const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
			assert.equal(boundary.entries[0].details.tasks.length, 1, "unread results remain available");
		} finally { await h.close(); }
	});
}

test("jobs finishing after a user interrupt stay queryable without restarting the agent until the next user prompt", async () => {
	const h = harness("print", false);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const tasks = [];
		for (const command of ["first", "second"]) {
			tasks.push((await h.startBg(command, { command })).structuredContent.task);
		}
		h.setIdle(false);
		h.handlers.get("turn_end")({ entries: [], outcome: "aborted" }, h.ctx);
		h.handlers.get("agent_before_settle")({ entries: [], outcome: "aborted" }, h.ctx);
		h.handlers.get("agent_settled")({ aborted: true }, h.ctx);
		h.setIdle(true);
		for (const call of h.calls) {
			assert.equal(call.signal.aborted, false, "interrupting the agent must not cancel accepted jobs");
			call.resolve(7);
		}
		await flush();
		h.clock.advance(24 * 60 * 60 * 1000);
		assert.equal(h.messages.length, 0, "late completions must not restart the interrupted agent");
		assert.equal(h.clock.timers.size, 0);
		const list = await h.tool.execute("list", { action: "list" });
		assert.ok(list.structuredContent.tasks.every((task) => task.status === "failed"));
		assert.equal(h.handlers.get("before_agent_start")?.({ messageType: "custom" }, h.ctx), undefined);
		assert.equal(h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx), undefined, "another extension's run must not release the interrupt");
		const output = await h.tool.execute("read", { action: "output", id: tasks[0].id });
		assert.equal(output.structuredContent.task.exit_code, 7);
		const resumed = h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Continue" }, h.ctx);
		assert.deepEqual(resumed.message.details.tasks.map((task) => task.id), [tasks[1].id]);
		assert.equal(h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx), undefined);
		await h.startBg("new", { command: "new" });
		h.calls[2].resolve();
		await flush();
		h.clock.advance(0);
		assert.equal(h.messages.length, 1, "the user prompt restores normal automatic delivery");
	} finally { await h.close(); }
});

test("registration wraps bash natively, streamlines background_task, and starts no session resources", async () => {
	const h = harness();
	try {
		const nativeBash = createBashToolDefinition(h.root);
		// Host contract drift check: wrapped bash must cover every native bash parameter and keep identical outputSchema.
		for (const key of Object.keys(nativeBash.parameters.properties)) {
			assert.ok(key in h.bash.parameters.properties, `wrapped bash missing native parameter: ${key}`);
		}
		assert.deepEqual(h.bash.outputSchema, nativeBash.outputSchema, "bash outputSchema must stay identical to native bashOutputSchema");
		assert.equal(h.bash.defaultActive, false, "bash override must not force-enable bash in read-only sessions");
		assert.equal(h.bash.executionMode, "sequential", "bash must serialize same-turn batches to avoid write/edit + bash races");
		assert.ok("run_in_background" in h.bash.parameters.properties);
		assert.ok("description" in h.bash.parameters.properties);
		assert.match(h.bash.parameters.properties.run_in_background.description, /Stdout\/stderr are saved to a unique per-task log; its path is reported on completion\./);
		assert.ok(h.bash.promptGuidelines.some((rule) => rule.includes("PI_*")));
		assert.ok(h.bash.promptGuidelines.some((rule) => rule.includes("over ~2 minutes")));
		assert.ok(h.bash.promptGuidelines.some((rule) => rule.includes("Never poll")));

		assert.equal(h.tool.name, "background_task");
		assert.equal(h.tool.exposure, "model-only");
		assert.deepEqual(h.tool.parameters.properties.action.enum, ["list", "output", "cancel"]);
		assert.match(h.tool.description, /Inspect or cancel/);
		assert.match(h.tool.description, /Up to 4 concurrent background tasks/);
		assert.match(h.tool.description, /session-scoped/);
		assert.equal(h.tool.promptSnippet, "Inspect or cancel background shell tasks (list, output, cancel)");
		assert.match(h.tool.parameters.properties.action.description, /never use to poll for completion/);
		assert.ok(h.tool.description.length < 500);
		assert.equal(h.tool.promptGuidelines.length, 1);
		assert.match(h.tool.promptGuidelines[0], /never to poll for completion/);
		assert.ok(h.tool.outputSchema);
		assert.equal(h.tool.annotations.readOnlyHint, false);
		assert.equal(h.tool.annotations.destructiveHint, true);
		assert.ok(h.shortcuts.has("alt+j"));
		assert.ok(h.shortcuts.has("alt+g"));
		assert.equal(h.clock.timers.size, 0);
		assert.equal(h.calls.length, 0);
		assert.equal((await h.tool.execute("early", { action: "list" })).isError, true);
	} finally { await h.close(); }
});

test("start keeps a concise next-step reminder while the prompt rule owns waiting policy", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const started = await h.startBg("start", { command: "sleep 60" });
		const { task } = started.structuredContent;
		const notice = "Completion will resume you automatically — do not poll its output or sleep while waiting. Continue independent work if any remains; otherwise end the turn now.";
		assert.equal(task.status, "running");
		assert.equal(started.structuredContent.background_task_id, task.id);
		assert.ok(started.content[0].text.includes(notice));
		assert.ok(!started.content[0].text.includes(task.log_path));
		assert.ok(!started.content[0].text.includes("session changes"));
		assert.ok(!h.tool.description.includes(notice), "declaration must not duplicate the whole start reminder");
		assert.match(h.tool.promptGuidelines[0], /never to poll for completion/);
		assert.equal(started.structuredContent.guidance, undefined);
		assert.equal(h.tool.outputSchema.properties.guidance, undefined);
		const list = await h.tool.execute("list", { action: "list" });
		const output = await h.tool.execute("output", { action: "output", id: task.id });
		assert.equal(list.structuredContent.tasks[0].status, "running", "status inspection does not require a completion notification");
		assert.equal(output.structuredContent.task.status, "running", "log inspection is allowed before completion");
		assert.equal(h.messages.length, 0, "running-task inspection does not wait for or create a notification");
		assert.equal(list.structuredContent.guidance, undefined);
		assert.equal(output.structuredContent.guidance, undefined);
		h.calls[0].resolve();
		await flush();
		h.clock.advance(0);
		assert.equal(h.messages.filter((entry) => entry.message.customType === "background-task-finished").length, 1);
	} finally { await h.close(); }
});

test("tools, clean panel, bottom footer and idle notifications share the same session jobs", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const parentSignal = new AbortController();
		const result = await h.startBg("start", { command: "sleep 60", description: "测试构建", timeout: 60 }, parentSignal.signal, undefined, h.ctx);
		assert.equal(result.isError, false);
		const job = result.structuredContent.task;
		assert.equal(job.status, "running");
		parentSignal.abort();
		assert.equal(h.calls[0].signal.aborted, false, "parent turn cancellation does not own the accepted background job");
		assert.equal(h.widgets.has("background-tasks"), false, "no counter above the native footer");
		assert.equal(h.clock.timers.size, 1, "a running task needs only its execution deadline, not a footer repaint timer");
		h.clock.advance(1000);
		const footer = h.footer;
		h.statuses.set("codex-edit", "editor: apply_patch");
		assert.equal(footer.render(140).at(-1), "editor: apply_patch · 1 shell · Alt+J");
		for (const width of [1, 8, 40, 80]) assert.ok(footer.render(width).every((line) => visibleWidth(line) <= width));
		assert.ok(h.widgets.has("scheduler") && h.widgets.has("herdr-subagents"));

		h.calls[0].onData(Buffer.from("captured build output\n"));
		h.open();
		assert.deepEqual(footer.render(140), [], "hide path, usage, model, editor status and shell count while inspecting");
		assert.match(h.panel.render(140).join("\n"), /captured build output/);
		assert.match(h.panel.render(140).join("\n"), /Runtime:  1s/);
		h.panel.handleInput("\x1b");
		await flush();
		assert.match(footer.render(140).at(-1), /editor: apply_patch · 1 shell/);
		assert.equal(h.messages.length, 0);
		const output = await h.tool.execute("output", { action: "output", id: job.id });
		assert.equal(output.structuredContent.output, "captured build output\n");
		assert.equal(output.details.output, undefined);

		h.calls[0].resolve(7);
		await flush();
		h.clock.advance(0);
		const completed = h.messages.filter((m) => m.message.customType === "background-task-finished");
		assert.equal(completed.length, 1);
		assert.deepEqual(completed[0].options, { triggerTurn: true, deliverAs: "steer" });
		assert.match(completed[0].message.content, /failed.*exit 7/);
		assert.doesNotMatch(completed[0].message.content, /captured build output/);
		assert.ok(!completed[0].message.content.includes(`background_task({action:"output",id:"${job.id}"})`), "complete small output needs no follow-up query");
		assert.ok(completed[0].message.content.includes(job.log_path), "completion points at the log for progressive inspection");
		assert.match(footer.render(140).join("\n"), /done/);
		h.clock.advance(4999);
		assert.match(footer.render(140).at(-1), /done/);
		h.clock.advance(1);
		assert.deepEqual(footer.render(140), h.native.render(140));
		assert.equal(h.clock.timers.size, 0);
		assert.equal((await h.tool.execute("history", { action: "output", id: job.id })).structuredContent.task.status, "failed");
		assert.ok(h.renders > 0);
	} finally { await h.close(); }
});

test("keyed TUI status follows staggered five-second completion expiry without running repaint timers", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		await h.startBg("first", { command: "first" });
		await h.startBg("second", { command: "second" });
		assert.equal(h.statuses.get("background-tasks"), "2 shells");
		assert.equal(h.clock.timers.size, 2, "only the two execution deadlines run");
		h.handlers.get("agent_settled")({ aborted: true });

		h.calls[0].resolve();
		await flush();
		assert.equal(h.statuses.get("background-tasks"), "1 shell · 1 done");
		h.clock.advance(3000);
		h.calls[1].resolve();
		await flush();
		assert.equal(h.statuses.get("background-tasks"), "0 shells · 2 done");

		h.clock.advance(2000);
		assert.equal(h.statuses.get("background-tasks"), "0 shells · 1 done");
		h.clock.advance(2999);
		assert.equal(h.statuses.get("background-tasks"), "0 shells · 1 done");
		h.clock.advance(1);
		assert.equal(h.statuses.has("background-tasks"), false);
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("cancel and shutdown are idempotent; new sessions cannot receive old completions", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const a = (await h.startBg("a", { command: "first" })).structuredContent.task;
		const b = (await h.startBg("b", { command: "second" })).structuredContent.task;
		await h.startBg("c", { command: "third" });
		await h.startBg("d", { command: "fourth" });
		assert.equal((await h.startBg("e", { command: "fifth" })).isError, true);
		const cancel = h.tool.execute("cancel", { action: "cancel", id: a.id });
		h.calls[0].reject(new Error("aborted"));
		assert.equal((await cancel).structuredContent.task.status, "cancelled");
		h.clock.advance(0);
		const count = h.messages.length;
		await h.tool.execute("again", { action: "cancel", id: a.id });
		assert.equal(h.messages.filter((m) => m.message.customType === "background-task-finished").length, 1);
		assert.equal(h.messages.length, count, "repeated cancel adds no notification");
		const shutdown = h.handlers.get("session_shutdown")({ reason: "reload" }, h.ctx);
		assert.equal(h.calls[1].signal.aborted, true);
		for (const call of h.calls.slice(1)) call.resolve();
		await shutdown;
		await h.handlers.get("session_start")({ reason: "reload" }, h.ctx);
		assert.equal((await h.tool.execute("old", { action: "output", id: b.id })).isError, true);
		assert.equal(h.messages.filter((m) => m.message.customType === "background-task-finished").length, 1);
		assert.equal(h.clock.timers.size, 0);
		assert.ok(h.widgets.has("scheduler") && h.widgets.has("herdr-subagents"));
	} finally { await h.close(); }
});

for (const [mode, hasUI] of [["rpc", true], ["print", false], ["json", false]]) {
	test(`${mode}: tools work without a TUI or render timer`, async () => {
		const h = harness(mode, hasUI);
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			const result = await h.startBg("job", { command: "ok" });
			assert.equal(result.structuredContent.task.status, "running");
			assert.equal(h.widgets.has("background-tasks"), false);
			assert.equal(h.clock.timers.size, 1, "only the execution deadline exists");
			if (hasUI) assert.match(h.statuses.get("background-tasks"), /1 shell/);
			h.calls[0].resolve();
			await flush();
			h.clock.advance(0);
			assert.equal(h.clock.timers.size, 0);
			assert.equal(h.statuses.has("background-tasks"), false);
			assert.equal(h.messages.at(-1).options.deliverAs, "steer");
		} finally { await h.close(); }
	});
}

test("bad actions, retired start/wait actions, irrelevant fields and aborted acceptance fail visibly; no slash commands", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		for (const params of [
			{ action: "other" }, { action: "notifications", enabled: false },
			{ action: "start", command: "x" }, { action: "wait" },
			{ action: "list", command: "ignored" },
			{ action: "output" }, { action: "cancel", id: "unknown" },
			{ action: "output", id: "x", extra: true },
		]) {
			const result = await h.tool.execute("bad", params);
			assert.equal(result.isError, true);
			assert.ok(result.structuredContent.error.length <= 500);
		}
		const abort = new AbortController(); abort.abort();
		assert.equal((await h.startBg("abort", { command: "x" }, abort.signal)).isError, true);
		assert.equal(h.commands.size, 0);
		assert.equal(h.calls.length, 0);
	} finally { await h.close(); }
});

for (const reason of ["new", "resume", "fork", "quit"]) {
	test(`${reason} shutdown suppresses old notifications, removes timers and isolates IDs`, async () => {
		const h = harness();
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			const job = (await h.startBg("start", { command: "pending" })).structuredContent.task;
			const stopping = h.handlers.get("session_shutdown")({ reason }, h.ctx);
			assert.equal(h.calls[0].signal.aborted, true);
			h.calls[0].reject(new Error("aborted"));
			await stopping;
			await h.handlers.get("session_start")({ reason }, h.ctx);
			assert.equal(h.messages.length, 0);
			assert.equal(h.clock.timers.size, 0);
			assert.equal((await h.tool.execute("old", { action: "output", id: job.id })).isError, true);
		} finally { await h.close(); }
	});
}

test("footer count opens one local panel; shutdown closes it and clears refresh timers", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		await h.startBg("a", { command: "first" });
		const footer = h.footer;
		const lines = footer.render(140);
		footer.handleMouse({ type: "click", button: "left", x: 1, y: lines.length - 1 });
		const original = h.panel;
		assert.ok(original);
		h.open();
		assert.equal(h.panel, original, "repeated open cannot stack interactions");
		assert.match(original.render(140).join("\n"), /Command:  first/);
		const shutdown = h.handlers.get("session_shutdown")({}, h.ctx);
		assert.equal(h.panel, undefined);
		assert.equal(h.calls[0].signal.aborted, true);
		h.calls[0].resolve();
		await shutdown;
		assert.equal(h.clock.timers.size, 0);
		assert.equal(h.footer, undefined);
	} finally { await h.close(); }
});

test("a pre-existing replacement footer keeps native status and Alt+J without taking footer ownership", async () => {
	const h = harness();
	try {
		const foreign = { render: () => ["another footer"], invalidate() {} };
		h.tui.children = [foreign];
		await h.handlers.get("session_start")({}, h.ctx);
		await h.startBg("start", { command: "first" });
		assert.equal(h.footer, undefined);
		assert.equal(h.widgets.has("background-tasks"), false, "temporary capture widget is cleaned on failure");
		assert.equal(h.statuses.get("background-tasks"), "1 shell");
		h.open();
		assert.match(h.panel.render(140).join("\n"), /Command:  first/);
		h.panel.handleInput("\x1b");
		await flush();
		const changes = h.footerChanges;
		h.calls[0].resolve();
		await h.handlers.get("session_shutdown")({}, h.ctx);
		assert.equal(h.footerChanges, changes, "shutdown must not replace a footer it never owned");
		assert.equal(h.statuses.has("background-tasks"), false);
		assert.equal(h.tui.children[0], foreign);
	} finally { await h.close(); }
});

test("a later replacement footer evicts the decorator without being clobbered on shutdown", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		await h.startBg("start", { command: "first" });
		const decorator = h.footer;
		const foreign = { render: () => ["another footer"], invalidate() {} };
		h.ctx.ui.setFooter(() => foreign);
		assert.notEqual(h.footer, decorator);
		assert.equal(h.footer, foreign);
		assert.equal(h.statuses.get("background-tasks"), "1 shell");
		h.open();
		assert.match(h.panel.render(140).join("\n"), /Command:  first/);
		h.panel.handleInput("\x1b");
		await flush();
		const changes = h.footerChanges;
		h.calls[0].resolve();
		await h.handlers.get("session_shutdown")({}, h.ctx);
		assert.equal(h.footerChanges, changes, "shutdown must not clear a later footer owner");
		assert.equal(h.footer, foreign);
		assert.equal(h.statuses.has("background-tasks"), false);
	} finally { await h.close(); }
});

const startTask = async (h, command = "build") => {
	await h.handlers.get("session_start")({}, h.ctx);
	h.setIdle(false);
	return (await h.startBg("start", { command }, undefined, undefined, h.ctx)).structuredContent.task;
};
const isPending = async (promise) => {
	await flush();
	return await Promise.race([promise.then(() => false), Promise.resolve().then(() => true)]);
};

test("repeated output reads of a running task return only new output", async () => {
	const h = harness("print", false);
	try {
		const task = await startTask(h);
		const read = () => h.tool.execute("read", { action: "output", id: task.id }, undefined, undefined, h.ctx);
		h.calls[0].onData(Buffer.from("scenario A ok\n"));
		assert.equal((await read()).structuredContent.output, "scenario A ok\n");
		h.clock.advance(9000);
		const same = await read();
		assert.equal(same.structuredContent.output, "");
		assert.match(same.content[0].text, /No new output since your last check; the task has been quiet for 9s/);
		assert.doesNotMatch(same.content[0].text, /scenario A ok/);
		assert.ok(same.content[0].text.includes(task.log_path));
		h.calls[0].onData(Buffer.from("scenario B ok\n"));
		h.open();
		const fresh = await read();
		assert.equal(fresh.structuredContent.output, "scenario B ok\n");
		assert.match(fresh.content[0].text, /Only output since your last check/);
		h.calls[0].resolve();
		await flush();
		assert.equal((await read()).structuredContent.output, "scenario A ok\nscenario B ok\n", "a finished task returns its whole tail");
	} finally { await h.close(); }
});

test("cancel defaults to the sole running task; unknown or ambiguous IDs return the task list without unhandled rejections", async () => {
	const h = harness("print", false);
	const unhandled = [];
	const onUnhandled = (reason) => unhandled.push(reason);
	process.on("unhandledRejection", onUnhandled);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);

		const noneCancel = await h.tool.execute("none-cancel", { action: "cancel" }, undefined, undefined, h.ctx);
		assert.equal(noneCancel.isError, true);
		assert.match(noneCancel.content[0].text, /No running background task to cancel/);
		assert.match(noneCancel.content[0].text, /No background tasks in this session\./);
		assert.equal(noneCancel.structuredContent.total, 0);

		const [started, guessed] = await Promise.all([
			h.startBg("start-1", { command: "first", description: "first job" }, undefined, undefined, h.ctx),
			h.tool.execute("cancel-bad", { action: "cancel", id: "bg-1" }, undefined, undefined, h.ctx),
		]);
		await flush();
		assert.equal(unhandled.length, 0, "unknown ID cancel must never leak an unhandled rejection");
		const first = started.structuredContent.task;
		assert.equal(guessed.isError, true);
		assert.match(guessed.content[0].text, /Unknown background task ID in this session: bg-1/);
		assert.ok(guessed.content[0].text.includes(first.id), "error includes the current task list");
		assert.deepEqual(guessed.structuredContent.tasks.map((task) => task.id), [first.id]);

		const badOutput = await h.tool.execute("bad-output", { action: "output", id: "bg-missing" }, undefined, undefined, h.ctx);
		assert.equal(badOutput.isError, true);
		assert.match(badOutput.content[0].text, /Unknown background task ID in this session: bg-missing/);
		assert.ok(badOutput.content[0].text.includes(first.id));

		h.calls[0].resolve();
		await flush();

		const noRunning = await h.tool.execute("no-running", { action: "cancel" }, undefined, undefined, h.ctx);
		assert.equal(noRunning.isError, true);
		assert.match(noRunning.content[0].text, /No running background task to cancel/);
		assert.ok(noRunning.content[0].text.includes(first.id));

		const second = (await h.startBg("start-2", { command: "second" }, undefined, undefined, h.ctx)).structuredContent.task;
		const third = (await h.startBg("start-3", { command: "third" }, undefined, undefined, h.ctx)).structuredContent.task;
		const ambiguous = await h.tool.execute("ambiguous-cancel", { action: "cancel" }, undefined, undefined, h.ctx);
		assert.equal(ambiguous.isError, true);
		assert.match(ambiguous.content[0].text, /cancel requires id when multiple background tasks are running/);
		assert.ok(ambiguous.content[0].text.includes(second.id) && ambiguous.content[0].text.includes(third.id));
		assert.equal(ambiguous.structuredContent.running, 2);

		h.calls[1].resolve();
		await flush();
		const cancelling = h.tool.execute("default-cancel", { action: "cancel" }, undefined, undefined, h.ctx);
		h.calls[2].reject(new Error("aborted"));
		const cancelled = await cancelling;
		assert.equal(cancelled.isError, false);
		assert.equal(cancelled.structuredContent.task.id, third.id);
		assert.equal(cancelled.structuredContent.task.status, "cancelled");
		assert.equal(unhandled.length, 0);
	} finally {
		process.off("unhandledRejection", onUnhandled);
		await h.close();
	}
});

test("foreground bash preserves native sync result, explicit hard timeout, 600s cap, and Esc abort", async () => {
	const h = harness("tui", true);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const syncPromise = h.bash.execute("fg-sync", { command: "echo hi" }, undefined, undefined, h.ctx);
		await flush();
		h.calls[0].onData(Buffer.from("hi\n"));
		h.calls[0].resolve(0);
		const syncRes = await syncPromise;
		assert.equal(syncRes.isError, undefined);
		assert.equal(syncRes.structuredContent.exit_code, 0);
		assert.equal(syncRes.structuredContent.output, "hi\n");
		assert.equal(syncRes.structuredContent.truncated, false);
		assert.equal(typeof syncRes.structuredContent.wall_time_seconds, "number");
		assert.equal(h.clock.timers.size, 0);

		// Explicit timeout > 600s is rejected.
		await assert.rejects(() => h.bash.execute("fg-too-long", { command: "sleep 700", timeout: 601 }, undefined, undefined, h.ctx), /cannot exceed 600 seconds/);

		// Explicit timeout (e.g. 150s) does NOT auto-background at 120s and hard-kills at 150s.
		const timedPromise = h.bash.execute("fg-timeout", { command: "probe", timeout: 150 }, undefined, undefined, h.ctx);
		await flush();
		h.clock.advance(120_000);
		assert.equal(await isPending(timedPromise), true, "explicit timeout must not auto-background at 120s");
		assert.equal(h.calls[1].signal.aborted, false);
		h.clock.advance(30_000);
		assert.equal(h.calls[1].signal.aborted, true, "explicit timeout kills process at deadline");
		h.calls[1].reject(new Error("aborted"));
		await assert.rejects(() => timedPromise, /Command timed out after 150 seconds/);

		// Parent signal abort (Esc) kills foreground process.
		const esc = new AbortController();
		const abortPromise = h.bash.execute("fg-abort", { command: "slow" }, esc.signal, undefined, h.ctx);
		await flush();
		esc.abort();
		assert.equal(h.calls[2].signal.aborted, true);
		h.calls[2].reject(new Error("aborted"));
		await assert.rejects(() => abortPromise, /Command aborted/);
	} finally { await h.close(); }
});

for (const mode of ["tui", "rpc"]) {
	test(`${mode}: foreground bash without explicit timeout auto-backgrounds at 120s losslessly`, async () => {
		const h = harness(mode, true);
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			h.setIdle(false);
			const parentSignal = new AbortController();
			const run = h.bash.execute("fg-auto", { command: "npm test", description: "Run full test suite" }, parentSignal.signal, undefined, h.ctx);
			await flush();
			h.calls[0].onData(Buffer.from("part 1\n"));
			h.clock.advance(119_999);
			assert.equal(await isPending(run), true);
			h.clock.advance(1);
			const promoted = await run;
			assert.equal(promoted.isError, false);
			assert.equal(promoted.structuredContent.backgrounded_reason, "auto_timeout");
			const task = promoted.structuredContent.task;
			assert.equal(task.status, "running");
			assert.match(promoted.content[0].text, /Moved to background \(still running after 2m\)/);
			assert.match(promoted.content[0].text, /part 1/);
			assert.ok(!promoted.content[0].text.includes(task.log_path), "promoted text must not expose log_path");

			// Aborting parent turn after promotion must NOT kill the promoted process.
			parentSignal.abort();
			assert.equal(h.calls[0].signal.aborted, false);
			h.calls[0].onData(Buffer.from("part 2\n"));
			h.calls[0].resolve(0);
			await flush();
			assert.equal(readFileSync(task.log_path, "utf8"), "part 1\npart 2\n");
			const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
			assert.equal(boundary.entries[0].details.tasks[0].id, task.id);
		} finally { await h.close(); }
	});
}

for (const mode of ["print", "json"]) {
	test(`${mode}: non-interactive mode never auto-backgrounds on 120s or steer`, async () => {
		const h = harness(mode, false);
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			const run = h.bash.execute("fg-print", { command: "long" }, undefined, undefined, h.ctx);
			await flush();
			h.clock.advance(180_000);
			h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
			h.setQueued(true);
			h.clock.advance(10_000);
			assert.equal(await isPending(run), true, `${mode} must keep foreground bash synchronous`);
			h.calls[0].resolve(0);
			const result = await run;
			assert.equal(result.structuredContent.exit_code, 0);
			assert.equal(result.structuredContent.background_task_id, undefined);
		} finally { await h.close(); }
	});
}

test("when all 4 background slots are full, 120s auto-background keeps command in foreground and notifies UI", async () => {
	const h = harness("tui", true);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		for (let i = 0; i < 4; i++) await h.startBg(`bg-${i}`, { command: `job-${i}` });
		const fg = h.bash.execute("fg-full", { command: "fg-job" }, undefined, undefined, h.ctx);
		await flush();
		h.clock.advance(120_000);
		assert.equal(await isPending(fg), true, "process must continue in foreground when slots are full");
		assert.equal(h.calls[4].signal.aborted, false);
		assert.ok(h.notices.some((n) => n.level === "warning" && n.message.includes("4/4")));
		h.calls[4].onData(Buffer.from("finished foreground\n"));
		h.calls[4].resolve(0);
		const res = await fg;
		assert.equal(res.structuredContent.exit_code, 0);
		assert.equal(res.structuredContent.output, "finished foreground\n");
	} finally { await h.close(); }
});

test("Alt+G promotes single and parallel foreground runs, disarms explicit timeout, and handles idle/full states", async () => {
	const h = harness("tui", true);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		// No active foreground run: Alt+G is a no-op with no notice.
		await h.backgroundForeground();
		assert.equal(h.notices.length, 0);

		// Two parallel foreground runs (one with explicit 10s timeout) both promote on Alt+G.
		const fg1 = h.bash.execute("fg-1", { command: "cmd1", timeout: 10 }, undefined, undefined, h.ctx);
		const fg2 = h.bash.execute("fg-2", { command: "cmd2" }, undefined, undefined, h.ctx);
		await flush();
		h.calls[0].onData(Buffer.from("one\n"));
		h.calls[1].onData(Buffer.from("two\n"));
		await h.backgroundForeground();
		const [r1, r2] = await Promise.all([fg1, fg2]);
		assert.equal(r1.structuredContent.backgrounded_reason, "manual");
		assert.equal(r2.structuredContent.backgrounded_reason, "manual");
		// Advancing past the original 10s foreground timeout must NOT kill cmd1.
		h.clock.advance(15_000);
		assert.equal(h.calls[0].signal.aborted, false);
		assert.equal(h.calls[1].signal.aborted, false);

		// Fill remaining 2 slots, then test Alt+G when full.
		await h.startBg("bg-3", { command: "cmd3" });
		await h.startBg("bg-4", { command: "cmd4" });
		const fg5 = h.bash.execute("fg-5", { command: "cmd5" }, undefined, undefined, h.ctx);
		await flush();
		await h.backgroundForeground();
		assert.equal(await isPending(fg5), true);
		assert.ok(h.notices.some((n) => n.message.includes("4/4")));
		h.calls[4].resolve(0);
		await fg5;
	} finally { await h.close(); }
});

test("steer auto-backgrounds after 5s with delayed re-check; follow-ups and consumed input do not", async () => {
	const h = harness("tui", true);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const fg = h.bash.execute("fg-steer", { command: "long-cmd" }, undefined, undefined, h.ctx);
		await flush();

		// Follow-up never promotes.
		h.handlers.get("input")({ streamingBehavior: "followUp" }, h.ctx);
		h.setQueued(true);
		h.clock.advance(6000);
		assert.equal(await isPending(fg), true, "followUp must not promote foreground bash");
		h.setQueued(false);

		// Extension-consumed steer (never enters Pi queue) never promotes.
		h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
		h.clock.advance(3000);
		assert.equal(await isPending(fg), true, "handled steer without queued message must not promote");

		// Real queued steer after 5s promotes once queued.
		h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
		assert.equal(await isPending(fg), true);
		h.setQueued(true);
		h.clock.advance(50);
		const promoted = await fg;
		assert.equal(promoted.structuredContent.backgrounded_reason, "user_steer");
		assert.equal(h.calls[0].signal.aborted, false);

		// Delivered user message resets steering; next foreground run starting early gets delayed 5s check.
		h.handlers.get("message_start")({ message: { role: "user" } }, h.ctx);
		h.setQueued(false);

		const fgEarly = h.bash.execute("fg-early", { command: "early-steer" }, undefined, undefined, h.ctx);
		await flush();
		h.clock.advance(1000);
		h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
		h.setQueued(true);
		h.clock.advance(50); // t=1050ms (< 5000ms): must wait until 5000ms
		assert.equal(await isPending(fgEarly), true);
		h.clock.advance(3949); // t=4999ms
		assert.equal(await isPending(fgEarly), true);
		h.clock.advance(1); // t=5000ms -> promotes!
		const promotedEarly = await fgEarly;
		assert.equal(promotedEarly.structuredContent.backgrounded_reason, "user_steer");
	} finally { await h.close(); }
});

test("nested/codemode bash calls reject run_in_background and never promote on 120s, Alt+G, or steer", async () => {
	const h = harness("tui", true);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.handlers.get("tool_call")({ toolName: "bash", toolCallId: "cm-1/1", parentToolCallId: "cm-1" }, h.ctx);
		await assert.rejects(
			() => h.bash.execute("cm-1/1", { command: "echo nope", run_in_background: true }, undefined, undefined, h.ctx),
			/not supported from nested\/codemode/,
		);

		h.handlers.get("tool_call")({ toolName: "bash", toolCallId: "cm-1/2", parentToolCallId: "cm-1" }, h.ctx);
		const nestedRun = h.bash.execute("cm-1/2", { command: "slow-nested" }, undefined, undefined, h.ctx);
		await flush();
		h.clock.advance(150_000);
		await h.backgroundForeground();
		h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
		h.setQueued(true);
		h.clock.advance(10_000);
		assert.equal(await isPending(nestedRun), true, "nested/codemode bash must stay strictly synchronous");
		h.calls[0].onData(Buffer.from("nested ok\n"));
		h.calls[0].resolve(0);
		const res = await nestedRun;
		assert.equal(res.structuredContent.exit_code, 0);
		assert.equal(res.structuredContent.output, "nested ok\n");
	} finally { await h.close(); }
});

test("large foreground output (>256 KiB) spills to disk and drains losslessly on promotion without orphan spill dirs", async () => {
	const h = harness("tui", true);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const fg = h.bash.execute("fg-large", { command: "generate-big" }, undefined, undefined, h.ctx);
		await flush();
		const chunk = Buffer.from("A".repeat(64 * 1024));
		for (let i = 0; i < 6; i++) h.calls[0].onData(chunk); // 384 KiB -> triggers spill to disk
		assert.equal(readdirSync(h.root).some((name) => name.startsWith("pi-bg-spool-")), true, "spool file created above 256 KiB");
		await h.backgroundForeground();
		const promoted = await fg;
		const task = promoted.structuredContent.task;
		assert.equal(readdirSync(h.root).some((name) => name.startsWith("pi-bg-spool-")), false, "spool directory cleaned up on promotion");
		h.calls[0].onData(Buffer.from("TAIL_MARKER\n"));
		h.calls[0].resolve(0);
		await flush();
		const full = readFileSync(task.log_path, "utf8");
		assert.equal(full.length, 6 * 64 * 1024 + "TAIL_MARKER\n".length);
		assert.ok(full.endsWith("TAIL_MARKER\n"));
	} finally { await h.close(); }
});
