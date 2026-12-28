import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { BackgroundTasks, MAX_BACKGROUND_TIMEOUT_SECONDS } from "../src/background-tasks.ts";
import { fixture, flush } from "./helpers.mjs";

test("start returns while execution is pending; four tasks own independent slots", async () => {
	const f = fixture();
	try {
		const first = f.tasks.start({ command: "sleep 60; printf done" }, f.root);
		const second = f.tasks.start({ command: "other", timeout: 60 }, f.root);
		const third = f.tasks.start({ command: "third", timeout: 60 }, f.root);
		const fourth = f.tasks.start({ command: "fourth", timeout: 60 }, f.root);
		assert.equal(first.status, "running");
		assert.equal(first.timeout, 1800);
		assert.equal(new Set([first.id, second.id, third.id, fourth.id]).size, 4);
		assert.equal(f.calls.length, 4);
		assert.throws(() => f.tasks.start({ command: "fifth" }, f.root), /four|4.*running/i);
		f.calls[0].onData(Buffer.from("hello\n"));
		assert.equal(f.tasks.output(first.id).output, "hello\n");
		f.calls[0].resolve();
		await flush();
		assert.equal(f.tasks.get(first.id).status, "succeeded");
		assert.equal(f.completed.length, 1);
		assert.equal(f.tasks.list().running, 3);
		assert.equal(f.tasks.get(first.id).capture_complete, true);
		assert.equal(readFileSync(first.log_path, "utf8"), "hello\n");
	} finally { await f.close(); }
});

test("timeout records its cause, aborts without a model, and retains the slot until cleanup", async () => {
	const f = fixture();
	try {
		const a = f.tasks.start({ command: "loop", timeout: 1 }, f.root);
		f.tasks.start({ command: "second" }, f.root);
		f.tasks.start({ command: "third" }, f.root);
		f.tasks.start({ command: "fourth" }, f.root);
		f.clock.advance(1000);
		assert.equal(f.calls[0].signal.aborted, true);
		assert.equal(f.tasks.get(a.id).status, "running");
		assert.throws(() => f.tasks.start({ command: "fifth" }, f.root), /four|4.*running/i);
		const cancel = f.tasks.cancel(a.id);
		f.calls[0].reject(new Error("aborted"));
		await cancel;
		assert.equal(f.tasks.get(a.id).status, "timed_out");
		assert.equal(f.completed.length, 1);
		await f.tasks.cancel(a.id);
		assert.equal(f.completed.length, 1);
	} finally { await f.close(); }
});

test("adopt preserves startedAt, drains buffered bytes losslessly, streams live data and handles cancel", async () => {
	const f = fixture();
	try {
		const startedAt = f.clock.now();
		f.clock.advance(120_000);
		let liveSink;
		let abortReason;
		const completion = Promise.withResolvers();
		const adopted = f.tasks.adopt({
			command: "npm test",
			description: "Run test suite",
			cwd: f.root,
			startedAt,
			drainInitialData: (sink) => {
				sink(Buffer.from("before-1\n"));
				sink(Buffer.from("before-2\n"));
			},
			attachData: (sink) => { liveSink = sink; },
			abort: (reason) => { abortReason = reason; },
			completion: completion.promise,
		});
		assert.equal(adopted.status, "running");
		assert.equal(adopted.started_at, startedAt);
		assert.equal(adopted.elapsed_seconds, 120);
		assert.equal(adopted.bytes, Buffer.byteLength("before-1\nbefore-2\n"));
		liveSink(Buffer.from("after-1\n"));
		assert.equal(f.tasks.output(adopted.id).output, "before-1\nbefore-2\nafter-1\n");
		const cancelling = f.tasks.cancel(adopted.id);
		assert.match(abortReason, /Cancelled/);
		completion.reject(new Error("aborted"));
		const cancelled = await cancelling;
		assert.equal(cancelled.status, "cancelled");
		assert.equal(readFileSync(adopted.log_path, "utf8"), "before-1\nbefore-2\nafter-1\n");
	} finally { await f.close(); }
});

test("adopt aborts the underlying execution when drained foreground output exceeds the task budget", async () => {
	const f = fixture({ limits: { taskBytes: 8, sessionBytes: 100 } });
	try {
		let aborted = false;
		const completion = Promise.withResolvers();
		const adopted = f.tasks.adopt({
			command: "noisy",
			cwd: f.root,
			startedAt: f.clock.now(),
			drainInitialData: (sink) => sink(Buffer.from("1234567890")),
			attachData: () => {},
			abort: () => { aborted = true; },
			completion: completion.promise,
		});
		assert.equal(aborted, true);
		completion.reject(new Error("aborted"));
		await flush();
		const result = f.tasks.output(adopted.id);
		assert.equal(result.status, "output_limit");
		assert.equal(result.output, "12345678");
		assert.equal(result.capture_complete, false);
	} finally { await f.close(); }
});

test("invalid inputs have no execution or log side effects", async () => {
	const f = fixture();
	try {
		for (const timeout of [0, -1, 1.5, MAX_BACKGROUND_TIMEOUT_SECONDS + 1, Infinity, NaN, "30"]) {
			assert.throws(() => f.tasks.start({ command: "x", timeout }, f.root), /timeout/i);
		}
		assert.throws(() => f.tasks.start({ command: " " }, f.root), /command/i);
		assert.throws(() => f.tasks.start({ command: "x", cwd: "missing" }, f.root), /directory/i);
		assert.throws(() => f.tasks.get("not-mine"), /unknown/i);
		assert.equal(f.calls.length, 0);
		assert.equal(f.tasks.list().total, 0);
	} finally { await f.close(); }
});

test("a shared runtime start failure rolls back the reserved slot, timer and log", async () => {
	const runtime = {
		start() { throw new Error("runtime rejected start"); },
		async cancel() { throw new Error("unexpected cancel"); },
	};
	const f = fixture({ runtime });
	try {
		assert.throws(() => f.tasks.start({ command: "never starts" }, f.root), /runtime rejected start/);
		assert.equal(f.tasks.list().total, 0);
		assert.equal(f.clock.timers.size, 0);
		assert.equal(f.calls.length, 0);
		assert.equal(readdirSync(f.root, { recursive: true }).some((entry) => String(entry).endsWith(".log")), false);
	} finally { await f.close(); }
});

test("shutdown is idempotent, suppresses notifications and removes only owned logs", async () => {
	const f = fixture();
	const task = f.tasks.start({ command: "pending" }, f.root);
	const shutdown = f.tasks.shutdown();
	assert.equal(f.calls[0].signal.aborted, true);
	f.calls[0].resolve();
	await shutdown;
	assert.equal(f.completed.length, 0);
	assert.equal(f.clock.timers.size, 0);
	assert.equal(existsSync(task.log_path), false);
	assert.equal(existsSync(f.root), true);
	assert.throws(() => f.tasks.start({ command: "x" }, f.root), /closed/i);
	await f.close();
});

for (const mode of ["task", "session"]) {
	test(`${mode} byte budget stops only the overflowing task and marks captured output incomplete`, async () => {
		const f = fixture({ limits: { taskBytes: mode === "task" ? 4 : 100, sessionBytes: mode === "session" ? 4 : 100 } });
		try {
			const job = f.tasks.start({ command: "large" }, f.root);
			f.calls[0].onData(Buffer.from("1234567"));
			assert.equal(f.calls[0].signal.aborted, true);
			f.calls[0].reject(new Error("aborted"));
			await flush();
			const result = f.tasks.output(job.id);
			assert.equal(result.status, "output_limit");
			assert.equal(result.output, "1234");
			assert.equal(result.bytes, 4);
			assert.equal(result.capture_complete, false);
			assert.equal(f.completed.length, 1);
			if (mode === "session") assert.throws(() => f.tasks.start({ command: "more" }, f.root), /budget/i);
			else assert.equal(f.tasks.start({ command: "more" }, f.root).status, "running");
		} finally { await f.close(); }
	});
}

test("log write failure aborts the job and reports bounded failure without escaping onData", async () => {
	const f = fixture({ logWrite() { throw new Error("disk full " + "x".repeat(10000)); } });
	try {
		const job = f.tasks.start({ command: "write" }, f.root);
		assert.doesNotThrow(() => f.calls[0].onData(Buffer.from("hello")));
		assert.equal(f.calls[0].signal.aborted, true);
		f.calls[0].reject(new Error("aborted"));
		await flush();
		assert.equal(f.tasks.get(job.id).status, "failed");
		assert.match(f.tasks.get(job.id).reason, /disk full/);
		assert.ok(f.tasks.get(job.id).reason.length <= 500);
		assert.equal(f.tasks.get(job.id).capture_complete, false);
	} finally { await f.close(); }
});

test("nonzero exit, null exit and spawn errors are final failures; first stop reason wins", async () => {
	const f = fixture();
	try {
		for (const outcome of [12, null, "spawn failed"]) {
			const task = f.tasks.start({ command: "failure" }, f.root);
			const call = f.calls.at(-1);
			if (typeof outcome === "string") call.reject(new Error(outcome));
			else call.resolve(outcome);
			await flush();
			assert.equal(f.tasks.get(task.id).status, "failed");
		}
		const job = f.tasks.start({ command: "cancel race", timeout: 1 }, f.root);
		const cancelled = f.tasks.cancel(job.id);
		f.clock.advance(1000);
		f.calls.at(-1).resolve(0);
		assert.equal((await cancelled).status, "cancelled");
		assert.equal(f.completed.length, 4);
	} finally { await f.close(); }
});

test("history is bounded in list, but older task outputs remain addressable; previews are safe", async () => {
	const f = fixture();
	try {
		let first;
		for (let i = 0; i < 25; i++) {
			const job = f.tasks.start({ command: "x".repeat(10000), description: "\u001b]0;bad\u0007hello\n" + "中".repeat(300), timeout: 7200 }, f.root);
			first ??= job;
			assert.ok(Array.from(job.description).length <= 200);
			assert.ok(!/[\x00-\x1f]/.test(job.description));
			f.calls.at(-1).resolve();
			await flush();
		}
		assert.equal(f.tasks.list().tasks.length, 20);
		assert.equal(f.tasks.list().total, 25);
		assert.equal(f.tasks.list().omitted, 5);
		assert.equal(f.tasks.output(first.id).status, "succeeded");
	} finally { await f.close(); }
});

test("explicit null timeout is not an unlimited/default timeout", async () => {
	const f = fixture();
	try { assert.throws(() => f.tasks.start({ command: "x", timeout: null }, f.root), /timeout/i); }
	finally { await f.close(); }
});

test("a log failure while cancellation drains output preserves the stop cause and reports lost capture", async () => {
	const f = fixture({ logWrite() { throw new Error("disk full while draining"); } });
	try {
		const job = f.tasks.start({ command: "write" }, f.root);
		const cancel = f.tasks.cancel(job.id);
		f.calls[0].onData(Buffer.from("buffered output"));
		f.calls[0].reject(new Error("aborted"));
		const result = await cancel;
		assert.equal(result.status, "cancelled");
		assert.equal(result.capture_complete, false);
		assert.match(result.reason, /disk full while draining/);
	} finally { await f.close(); }
});

test("short OS writes preserve all UTF-8 output in owner-only logs", async () => {
	const f = fixture({ logWrite: (fd, data) => writeSync(fd, data.subarray(0, 2)) });
	try {
		const job = f.tasks.start({ command: "unicode" }, f.root);
		f.calls[0].onData(Buffer.from("中文🙂\n"));
		f.calls[0].resolve();
		await flush();
		assert.equal(f.tasks.output(job.id).output, "中文🙂\n");
		assert.equal(statSync(job.log_path).mode & 0o777, 0o600);
		assert.equal(statSync(dirname(job.log_path)).mode & 0o777, 0o700);
	} finally { await f.close(); }
});

test("log creation failure rejects before execution; missing active logs abort visibly", async () => {
	const f = fixture();
	const invalid = new BackgroundTasks({ operations: f.operations, logRoot: join(f.root, "missing") });
	try {
		assert.throws(() => invalid.start({ command: "x" }, f.root), /ENOENT/);
		assert.equal(f.calls.length, 0);
		const job = f.tasks.start({ command: "pending" }, f.root);
		unlinkSync(job.log_path);
		assert.throws(() => f.tasks.output(job.id), /Cannot read/);
		assert.equal(f.calls[0].signal.aborted, true);
		f.calls[0].reject(new Error("aborted"));
		await flush();
		assert.equal(f.tasks.get(job.id).status, "failed");
		assert.equal(f.tasks.get(job.id).capture_complete, false);
	} finally { await invalid.shutdown(); await f.close(); }
});
