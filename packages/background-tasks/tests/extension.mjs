import assert from "node:assert/strict";
import { unlinkSync } from "node:fs";
import { test } from "node:test";
import { KeybindingsManager, TUI_KEYBINDINGS, visibleWidth } from "@earendil-works/pi-tui";
import { FooterComponent } from "@earendil-works/pi-coding-agent";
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
	let tool, renders = 0, footerChanges = 0, idle = true, failSend = false, queued = false;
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
		sessionManager: { getSessionId: () => "background-task-fixture" },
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
		registerTool(value) { tool = value; },
		registerShortcut(name, value) { shortcuts.set(name, value); },
		registerCommand(name, value) { commands.set(name, value); },
		sendMessage(message, options) {
			if (failSend) { failSend = false; throw new Error("Fixture delivery rejected"); }
			messages.push({ message, options });
		},
	};
	register(pi, { operations: f.operations, clock: f.clock, logRoot: f.root, ...dependencies });
	return {
		...f, handlers, commands, messages, notices, widgets, statuses, idleChecks, ctx, tui, native,
		setIdle(value) { idle = value; },
		setQueued(value) { queued = value; },
		failNextSend() { failSend = true; },
		get panel() { return panel; },
		get footer() { return footer; },
		get footerChanges() { return footerChanges; },
		open() { void shortcuts.get("alt+j").handler(ctx); },
		get tool() { return tool; }, get renders() { return renders; },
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
		for (const command of ["first", "second"]) await h.tool.execute(command, { action: "start", command });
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
		const task = (await h.tool.execute("start", { action: "start", command: "build" })).structuredContent.task;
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
			const task = (await h.tool.execute(`start-${i}`, { action: "start", command: `build-${i}`, description: "界".repeat(200) })).structuredContent.task;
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
		const broken = (await h.tool.execute("broken", { action: "start", command: "broken" })).structuredContent.task;
		const healthy = (await h.tool.execute("healthy", { action: "start", command: "healthy" })).structuredContent.task;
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
		const task = (await h.tool.execute("start", { action: "start", command: "build" })).structuredContent.task;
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
		await h.tool.execute("slow", { action: "start", command: "slow", timeout: 1 });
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
		await h.tool.execute("empty", { action: "start", command: "empty" });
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
		await h.tool.execute("start", { action: "start", command: "first" });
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
		await h.tool.execute("start", { action: "start", command: "first" });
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
		await h.tool.execute("start", { action: "start", command: "first" });
		h.calls[0].resolve();
		await flush();
		h.clock.advance(61000);
		await h.tool.execute("second", { action: "start", command: "second" });
		h.calls[1].resolve();
		await flush();
		assert.equal(h.clock.timers.size, 1);
		const checks = h.idleChecks.length;
		h.clock.advance(0);
		assert.equal(h.idleChecks.length, checks, "a new completion must not restart an active backoff");
		const boundary = h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx);
		assert.equal(boundary.entries[0].details.tasks.length, 2);
		assert.equal(h.clock.timers.size, 0, "the boundary must not wait for the 30-second timer");
		await h.tool.execute("third", { action: "start", command: "third" });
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
			const task = (await h.tool.execute("start", { action: "start", command: "first" })).structuredContent.task;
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
		const task = (await h.tool.execute("start", { action: "start", command: "first" })).structuredContent.task;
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
		const a = (await h.tool.execute("a", { action: "start", command: "first" })).structuredContent.task;
		const b = (await h.tool.execute("b", { action: "start", command: "second" })).structuredContent.task;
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
		for (const command of ["first", "second"]) await h.tool.execute(command, { action: "start", command });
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
		for (const command of ["first", "second"]) await h.tool.execute(command, { action: "start", command });
		h.calls[0].resolve();
		h.calls[1].resolve(1);
		await flush();
		h.clock.advance(0);
		assert.equal(h.messages.length, 1);
		assert.equal(h.messages[0].message.details.tasks.length, 2);
		const task = (await h.tool.execute("third", { action: "start", command: "third" })).structuredContent.task;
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
		await h.tool.execute("start", { action: "start", command: "long", timeout: 7200 });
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
			await h.tool.execute("start", { action: "start", command: "first" });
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
			tasks.push((await h.tool.execute(command, { action: "start", command })).structuredContent.task);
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
		await h.tool.execute("new", { action: "start", command: "new" });
		h.calls[2].resolve();
		await flush();
		h.clock.advance(0);
		assert.equal(h.messages.length, 1, "the user prompt restores normal automatic delivery");
	} finally { await h.close(); }
});

test("registration is compact, adds one tool-scoped wait rule and starts no session resources", async () => {
	const h = harness();
	try {
		const guideline = "After starting background_task, continue only work independent of its result. If none remains and the next step needs the result within a few minutes, use background_task wait; otherwise end the turn, and completion resumes the agent automatically. Use background_task list or output only when needed for a current decision, never to poll for completion. Do not use Bash sleep or log-tail commands as a substitute.";
		assert.equal(h.tool.name, "background_task");
		assert.equal(h.tool.exposure, "model-only");
		assert.equal(h.tool.description, "Use for finite commands expected to exceed 30 seconds (for example, full builds or test suites) or long one-shot waits; use bash for quick commands. Runs up to two concurrent tasks with automatic completion notifications. Tasks and logs are session-scoped and do not survive reload or exit.");
		assert.equal(h.tool.promptSnippet, "Run long-running shell commands or one-shot waits without blocking");
		assert.match(h.tool.parameters.properties.action.description, /start returns a task ID immediately/);
		assert.match(h.tool.parameters.properties.action.description, /list checks status only for a current decision/);
		assert.equal(h.tool.parameters.properties.command.description, "Shell command for start; may be multi-line. Runs locally, with stdin closed. Stdout/stderr are saved to a unique per-task log; its path is reported on completion.");
		assert.ok(h.tool.description.length < 500);
		assert.deepEqual(h.tool.promptGuidelines, [guideline]);
		assert.ok(h.tool.outputSchema);
		assert.equal(h.tool.annotations.readOnlyHint, false);
		assert.equal(h.tool.annotations.destructiveHint, true);
		assert.equal(h.clock.timers.size, 0);
		assert.equal(h.calls.length, 0);
		assert.equal((await h.tool.execute("early", { action: "list" })).isError, true);
	} finally { await h.close(); }
});

test("start keeps a concise next-step reminder while the prompt rule owns waiting policy", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		const started = await h.tool.execute("start", { action: "start", command: "sleep 60" });
		const { task } = started.structuredContent;
		const notice = "Completion will resume you automatically. Continue independent work if any remains; otherwise use wait if the next step needs this result soon, or end the turn now.";
		assert.equal(task.status, "running");
		assert.ok(started.content[0].text.includes(notice));
		assert.match(started.content[0].text, /use wait if the next step needs this result soon, or end the turn now/);
		assert.doesNotMatch(started.content[0].text, /Bash sleep|list\/output solely to wait/);
		assert.ok(!started.content[0].text.includes(task.log_path));
		assert.ok(!started.content[0].text.includes("session changes"));
		assert.ok(!h.tool.description.includes(notice), "declaration must not duplicate the whole start reminder");
		assert.match(h.tool.promptGuidelines[0], /never to poll for completion/);
		assert.match(h.tool.description, /automatic completion notifications/);
		assert.match(h.tool.description, /session-scoped and do not survive reload or exit/);
		assert.match(h.tool.parameters.properties.action.description, /only for a current decision/);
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
		const result = await h.tool.execute("start", { action: "start", command: "sleep 60", description: "测试构建", timeout: 60 }, parentSignal.signal, undefined, h.ctx);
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
		await h.tool.execute("first", { action: "start", command: "first" });
		await h.tool.execute("second", { action: "start", command: "second" });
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
		const a = (await h.tool.execute("a", { action: "start", command: "first" })).structuredContent.task;
		const b = (await h.tool.execute("b", { action: "start", command: "second" })).structuredContent.task;
		assert.equal((await h.tool.execute("c", { action: "start", command: "third" })).isError, true);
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
		h.calls[1].resolve();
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
			const result = await h.tool.execute("job", { action: "start", command: "ok" });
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

test("bad actions, irrelevant fields and aborted acceptance fail visibly; no slash commands", async () => {
	const h = harness();
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		for (const params of [
			{ action: "other" }, { action: "notifications", enabled: false }, { action: "start" }, { action: "list", command: "ignored" },
			{ action: "output" }, { action: "cancel", id: "unknown" },
			{ action: "start", command: "x", id: "irrelevant" },
		]) {
			const result = await h.tool.execute("bad", params);
			assert.equal(result.isError, true);
			assert.ok(result.structuredContent.error.length <= 500);
		}
		const abort = new AbortController(); abort.abort();
		assert.equal((await h.tool.execute("abort", { action: "start", command: "x" }, abort.signal)).isError, true);
		assert.equal(h.commands.size, 0);
		assert.equal(h.calls.length, 0);
	} finally { await h.close(); }
});

for (const reason of ["new", "resume", "fork", "quit"]) {
	test(`${reason} shutdown suppresses old notifications, removes timers and isolates IDs`, async () => {
		const h = harness();
		try {
			await h.handlers.get("session_start")({}, h.ctx);
			const job = (await h.tool.execute("start", { action: "start", command: "pending" })).structuredContent.task;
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
		await h.tool.execute("a", { action: "start", command: "first" });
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
		await h.tool.execute("start", { action: "start", command: "first" });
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
		await h.tool.execute("start", { action: "start", command: "first" });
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

const waiting = async (h, command = "build") => {
	await h.handlers.get("session_start")({}, h.ctx);
	h.setIdle(false);
	return (await h.tool.execute("start", { action: "start", command }, undefined, undefined, h.ctx)).structuredContent.task;
};
const isPending = async (promise) => {
	await flush();
	return await Promise.race([promise.then(() => false), Promise.resolve().then(() => true)]);
};

test("wait returns the result as soon as the task ends and consumes its completion notice", async () => {
	const h = harness("print", false);
	try {
		const task = await waiting(h);
		const wait = h.tool.execute("wait", { action: "wait", id: task.id, timeout: 1500 }, undefined, undefined, h.ctx);
		h.clock.advance(125_000);
		assert.equal(await isPending(wait), true);
		h.calls[0].onData(Buffer.from("2 failed\n"));
		h.calls[0].resolve(7);
		const result = await wait;
		assert.equal(result.isError, true, "a failed task reads the same through wait and output");
		assert.equal(result.structuredContent.action, "wait");
		assert.equal(result.structuredContent.task.exit_code, 7);
		assert.equal(result.structuredContent.output, "2 failed\n");
		assert.equal(h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx), undefined, "no duplicate completion");
		assert.equal(h.clock.timers.size, 0);
		const again = await h.tool.execute("again", { action: "wait", id: task.id }, undefined, undefined, h.ctx);
		assert.equal(again.structuredContent.task.status, "failed", "waiting on an ended task returns at once");
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("wait gives up after at most four minutes with only new output and leaves the task running", async () => {
	const h = harness("print", false);
	try {
		const task = await waiting(h);
		h.calls[0].onData(Buffer.from("old line\n"));
		await h.tool.execute("read", { action: "output", id: task.id }, undefined, undefined, h.ctx);
		const wait = h.tool.execute("wait", { action: "wait", id: task.id, timeout: 1500 }, undefined, undefined, h.ctx);
		h.calls[0].onData(Buffer.from("new line\n"));
		h.clock.advance(239_999);
		assert.equal(await isPending(wait), true);
		h.clock.advance(1);
		const result = await wait;
		assert.equal(result.isError, false);
		assert.match(result.content[0].text, /^Still running after waiting 4m\. If nothing independent is left, end the turn/);
		assert.equal(result.structuredContent.output, "new line\n");
		assert.equal(result.structuredContent.task.status, "running");
		assert.equal(h.calls[0].signal.aborted, false);
		assert.equal(h.clock.timers.size, 1, "only the execution deadline remains");
		const short = h.tool.execute("short", { action: "wait", id: task.id, timeout: 5 }, undefined, undefined, h.ctx);
		h.clock.advance(5000);
		assert.match((await short).content[0].text, /after waiting 5s[\s\S]*No new output since your last check/);
		h.calls[0].resolve();
		await flush();
		assert.equal(h.handlers.get("turn_end")({ entries: [], outcome: "completed" }, h.ctx).entries[0].details.tasks[0].id, task.id, "a later completion is still delivered");
	} finally { await h.close(); }
});

test("a steering message ends wait once it is queued; follow-ups and handled input do not", async () => {
	const h = harness("print", false);
	try {
		const task = await waiting(h);
		const start = () => h.tool.execute("wait", { action: "wait", id: task.id }, undefined, undefined, h.ctx);
		const wait = start();
		h.handlers.get("input")({ streamingBehavior: "followUp" }, h.ctx);
		h.setQueued(true);
		h.clock.advance(5000);
		assert.equal(await isPending(wait), true, "a follow-up asks to wait for the agent");
		h.setQueued(false);
		h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
		h.clock.advance(3000);
		assert.equal(await isPending(wait), true, "input handled by another extension queues nothing");
		h.handlers.get("input")({ streamingBehavior: "steer" }, h.ctx);
		assert.equal(await isPending(wait), true, "returning before the message is queued would skip it");
		h.setQueued(true);
		h.clock.advance(50);
		assert.match((await wait).content[0].text, /^Wait stopped because the user sent a message\. Reply to it in text before you call wait again\./);
		assert.equal(h.calls[0].signal.aborted, false);
		assert.match((await start()).content[0].text, /^Wait stopped because the user sent a message/, "a message queued before the call also ends it");
		h.handlers.get("message_start")({ message: { role: "user" } }, h.ctx);
		const next = start();
		h.clock.advance(5000);
		assert.equal(await isPending(next), true, "a delivered message no longer interrupts");
		h.calls[0].resolve();
		assert.equal((await next).structuredContent.task.status, "succeeded");
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("aborting wait keeps the task running; shutdown ends a pending wait", async () => {
	const h = harness("print", false);
	try {
		const task = await waiting(h);
		const abort = new AbortController();
		const wait = h.tool.execute("wait", { action: "wait", id: task.id }, abort.signal, undefined, h.ctx);
		await flush();
		abort.abort();
		const aborted = await wait;
		assert.equal(aborted.isError, true);
		assert.match(aborted.content[0].text, /Wait aborted; the task keeps running/);
		assert.equal(h.calls[0].signal.aborted, false);
		assert.equal(h.clock.timers.size, 1);
		assert.equal((await h.tool.execute("empty-id", { action: "wait", id: "" }, undefined, undefined, h.ctx)).isError, true);
		const pending = h.tool.execute("wait", { action: "wait", id: task.id }, undefined, undefined, h.ctx);
		await flush();
		const shutdown = h.handlers.get("session_shutdown")({}, h.ctx);
		h.calls[0].reject(new Error("aborted"));
		await Promise.all([shutdown, pending]);
		assert.equal(h.clock.timers.size, 0);
	} finally { await h.close(); }
});

test("repeated output reads of a running task return only new output", async () => {
	const h = harness("print", false);
	try {
		const task = await waiting(h);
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

test("wait and cancel default to the sole running task; unknown or ambiguous IDs return the task list without unhandled rejections", async () => {
	const h = harness("print", false);
	const unhandled = [];
	const onUnhandled = (reason) => unhandled.push(reason);
	process.on("unhandledRejection", onUnhandled);
	try {
		await h.handlers.get("session_start")({}, h.ctx);
		h.setIdle(false);

		const noneWait = await h.tool.execute("none-wait", { action: "wait" }, undefined, undefined, h.ctx);
		assert.equal(noneWait.isError, true);
		assert.match(noneWait.content[0].text, /No running background task to wait/);
		assert.match(noneWait.content[0].text, /No background tasks in this session\./);
		assert.equal(noneWait.structuredContent.total, 0);

		const noneCancel = await h.tool.execute("none-cancel", { action: "cancel" }, undefined, undefined, h.ctx);
		assert.equal(noneCancel.isError, true);
		assert.match(noneCancel.content[0].text, /No running background task to cancel/);

		// Parallel start + guessed unknown ID wait (exact crash regression) must not trigger unhandledRejection.
		const [started, guessed] = await Promise.all([
			h.tool.execute("start-1", { action: "start", command: "first", description: "first job" }, undefined, undefined, h.ctx),
			h.tool.execute("wait-bad", { action: "wait", id: "bg-1" }, undefined, undefined, h.ctx),
		]);
		await flush();
		assert.equal(unhandled.length, 0, "unknown ID wait must never leak an unhandled rejection");
		const first = started.structuredContent.task;
		assert.equal(guessed.isError, true);
		assert.match(guessed.content[0].text, /Unknown background task ID in this session: bg-1/);
		assert.ok(guessed.content[0].text.includes(first.id), "error includes the current task list");
		assert.deepEqual(guessed.structuredContent.tasks.map((task) => task.id), [first.id]);

		for (const action of ["output", "cancel"]) {
			const bad = await h.tool.execute(`bad-${action}`, { action, id: "bg-missing" }, undefined, undefined, h.ctx);
			assert.equal(bad.isError, true);
			assert.match(bad.content[0].text, /Unknown background task ID in this session: bg-missing/);
			assert.ok(bad.content[0].text.includes(first.id));
		}

		// Sole running task: wait without id waits for it.
		const defaultWait = h.tool.execute("default-wait", { action: "wait" }, undefined, undefined, h.ctx);
		h.calls[0].onData(Buffer.from("sole output\n"));
		h.calls[0].resolve();
		const waited = await defaultWait;
		assert.equal(waited.isError, false);
		assert.equal(waited.structuredContent.task.id, first.id);
		assert.equal(waited.structuredContent.output, "sole output\n");

		// Zero running tasks when history exists: wait/cancel without id fail with the finished task in the list.
		const noRunning = await h.tool.execute("no-running", { action: "wait" }, undefined, undefined, h.ctx);
		assert.equal(noRunning.isError, true);
		assert.match(noRunning.content[0].text, /No running background task to wait/);
		assert.ok(noRunning.content[0].text.includes(first.id));

		// Two running tasks: wait/cancel without id fail and return both IDs.
		const second = (await h.tool.execute("start-2", { action: "start", command: "second" }, undefined, undefined, h.ctx)).structuredContent.task;
		const third = (await h.tool.execute("start-3", { action: "start", command: "third" }, undefined, undefined, h.ctx)).structuredContent.task;
		for (const action of ["wait", "cancel"]) {
			const ambiguous = await h.tool.execute(`ambiguous-${action}`, { action }, undefined, undefined, h.ctx);
			assert.equal(ambiguous.isError, true);
			assert.match(ambiguous.content[0].text, new RegExp(`${action} requires id when multiple background tasks are running`));
			assert.ok(ambiguous.content[0].text.includes(second.id) && ambiguous.content[0].text.includes(third.id));
			assert.equal(ambiguous.structuredContent.running, 2);
		}

		// Finish one so only one running task remains; cancel without id cancels that sole running task.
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
