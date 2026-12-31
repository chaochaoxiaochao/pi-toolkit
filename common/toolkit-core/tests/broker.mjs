import assert from "node:assert/strict";
import {
	bindSessionJobRuntime,
	hasActiveSessionJobs,
	SESSION_JOB_BROKER_SYMBOL,
} from "../src/session-jobs/index.ts";

class FakeApi {
	handlers = new Map();
	messages = [];
	on(event, handler) {
		const handlers = this.handlers.get(event) ?? [];
		handlers.push(handler);
		this.handlers.set(event, handlers);
		return () => {};
	}
	sendMessage(message, options) { this.messages.push({ message, options }); }
	async emit(event, payload, context) {
		const results = [];
		for (const handler of this.handlers.get(event) ?? []) results.push(await handler(payload, context));
		return results;
	}
}

function context(id) {
	return {
		cwd: "/tmp",
		isIdle: () => true,
		sessionManager: { getSessionId: () => id },
		ui: { notify() {} },
	};
}

const root = globalThis;
delete root[SESSION_JOB_BROKER_SYMBOL];
const firstApi = new FakeApi();
const secondApi = new FakeApi();
const first = bindSessionJobRuntime(firstApi);
const second = bindSessionJobRuntime(secondApi);
const sharedContext = context("same");
assert.equal(hasActiveSessionJobs(sharedContext.sessionManager), false, "no broker means no active session jobs");
await firstApi.emit("session_start", {}, sharedContext);
await secondApi.emit("session_start", {}, sharedContext);
assert.equal(first.runtime(), second.runtime(), "separately bound extensions must share the active runtime");
assert.equal(hasActiveSessionJobs(sharedContext.sessionManager), false, "idle runtime has no active session jobs");
assert.equal(hasActiveSessionJobs({ getSessionId: () => "same" }), false, "a different sessionManager instance is not active");
let finishBg;
const bg = first.requireRuntime().start({
	kind: "shell",
	label: "background work",
	run: () => new Promise((resolve) => { finishBg = () => resolve({ status: "completed" }); }),
});
assert.equal(hasActiveSessionJobs(sharedContext.sessionManager), true, "a running background job counts as active");
finishBg();
await bg.settled;
assert.equal(hasActiveSessionJobs(sharedContext.sessionManager), false, "a finished job without pending delivery is no longer active");
let finishFg;
const fg = first.requireRuntime().start({
	kind: "shell",
	label: "foreground work",
	foreground: true,
	run: () => new Promise((resolve) => { finishFg = () => resolve({ status: "completed" }); }),
});
assert.equal(hasActiveSessionJobs(sharedContext.sessionManager), false, "a foreground job does not count as background work");
finishFg();
await fg.settled;
const previous = first.requireRuntime();
await firstApi.emit("session_shutdown", {}, sharedContext);
assert.equal(first.runtime(), undefined, "shutdown must invalidate the binding that deactivated the session");
assert.equal(second.runtime(), previous, "remaining bindings keep the shared session alive until their shutdown handler runs");
await secondApi.emit("session_shutdown", {}, sharedContext);
assert.equal(second.runtime(), undefined);

const reloadApi = new FakeApi();
const reload = bindSessionJobRuntime(reloadApi);
const reloadContext = context("next");
await reloadApi.emit("session_start", {}, reloadContext);
assert.notEqual(reload.requireRuntime(), previous, "reload must create a fresh runtime");
assert.notEqual(reload.requireRuntime().ownerId, previous.ownerId, "new activations must have unique owner identities");
await reloadApi.emit("session_shutdown", {}, reloadContext);

delete root[SESSION_JOB_BROKER_SYMBOL];
const duplicateApi = new FakeApi();
const boundaryFirst = bindSessionJobRuntime(duplicateApi);
const boundarySecond = bindSessionJobRuntime(duplicateApi);
const duplicateContext = context("duplicate");
await duplicateApi.emit("session_start", {}, duplicateContext);
const render = (entries) => ({ customType: "done", content: entries.map((entry) => entry.payload).join(""), display: true, details: {} });
boundaryFirst.enqueueDelivery({ id: "one", group: "same", payload: "x".repeat(12_000), render });
boundarySecond.enqueueDelivery({ id: "two", group: "same", payload: "y".repeat(12_000), render });
const boundaryResults = await duplicateApi.emit("turn_end", { outcome: "completed", entries: [] }, duplicateContext);
assert.equal(boundaryResults.filter(Boolean).length, 1, "one Pi boundary must drain the shared delivery inbox once");
assert.equal(boundaryFirst.hasPendingDeliveries(), true, "the byte cap must leave the second completion pending");
assert.equal(hasActiveSessionJobs(duplicateContext.sessionManager), true, "a pending delivery counts as active session work");
await duplicateApi.emit("session_shutdown", {}, duplicateContext);

root[SESSION_JOB_BROKER_SYMBOL] = { protocolVersion: 99, generation: 0 };
assert.throws(() => bindSessionJobRuntime(new FakeApi()), /protocol mismatch/);
assert.throws(() => hasActiveSessionJobs(duplicateContext.sessionManager), /protocol mismatch/);
delete root[SESSION_JOB_BROKER_SYMBOL];
console.log("PASS session job broker");
