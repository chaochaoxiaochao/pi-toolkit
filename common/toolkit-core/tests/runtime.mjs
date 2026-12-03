import assert from "node:assert/strict";
import { SessionJobRuntime } from "../src/session-jobs/index.ts";

let now = 100;
const runtime = new SessionJobRuntime({ ownerId: "session-1", maxRunning: 2, clock: { now: () => now++ } });
let release;
const gate = new Promise((resolve) => { release = resolve; });
const first = runtime.start({
	kind: "test",
	label: "first",
	explicitAcceptance: true,
	async run(ctx) {
		await Promise.resolve();
		ctx.reportProgress({ step: 1 });
		ctx.accept();
		await gate;
		return { result: "done" };
	},
});
assert.equal(runtime.get(first.id).accepted, false);
assert.equal((await first.accepted).accepted, true);
assert.deepEqual(runtime.get(first.id).progress?.value, { step: 1 });
release();
const completed = await first.settled;
assert.equal(completed.status, "completed");
assert.equal(completed.result, "done");
assert.equal(runtime.consume(first.id), true);
assert.equal(runtime.consume(first.id), false);

const cancelled = runtime.start({
	kind: "test",
	label: "cancel",
	async run({ signal }) {
		await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
		return { result: "late" };
	},
});
assert.equal((await runtime.cancel(cancelled.id)).status, "cancelled");

const authoritative = runtime.start({
	kind: "test",
	label: "authoritative",
	async run({ signal }) {
		await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
		return { status: "completed", result: "report", authoritative: true };
	},
});
assert.equal((await runtime.cancel(authoritative.id)).status, "completed");
assert.equal(runtime.get(authoritative.id).result, "report");

let acceptAfterAbort;
const abortedBeforeAcceptance = runtime.start({
	kind: "test",
	label: "abort-before-accept",
	explicitAcceptance: true,
	async run({ signal, accept }) {
		acceptAfterAbort = accept;
		await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
		accept();
		return { status: "cancelled" };
	},
});
const abortedSnapshot = await runtime.cancel(abortedBeforeAcceptance.id);
assert.equal(abortedSnapshot.status, "cancelled");
assert.equal((await abortedBeforeAcceptance.accepted).accepted, false);
acceptAfterAbort();
assert.equal(runtime.get(abortedBeforeAcceptance.id).accepted, false);

const failed = runtime.start({
	kind: "test",
	label: "failed",
	async run() { throw new Error("boom"); },
});
assert.equal((await failed.settled).status, "failed");
assert.equal(runtime.get(failed.id).error, "boom");

let unacceptedCompletions = 0;
const unaccepted = runtime.start({
	kind: "test",
	label: "unaccepted",
	explicitAcceptance: true,
	async run() { throw new Error("before acceptance"); },
	completion() { unacceptedCompletions++; },
});
assert.equal((await unaccepted.accepted).accepted, false);
assert.equal((await unaccepted.settled).status, "failed");
assert.equal(unacceptedCompletions, 0);
assert.throws(() => runtime.start({ id: " ", kind: "test", label: "invalid", async run() { return {}; } }), /must not be empty/);

await runtime.shutdown();
assert.throws(() => runtime.start({ kind: "test", label: "closed", async run() { return {}; } }), /closed/);
console.log("PASS session job runtime");
