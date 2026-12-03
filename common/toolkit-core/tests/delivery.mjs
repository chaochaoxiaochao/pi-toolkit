import assert from "node:assert/strict";
import { PiBoundaryDelivery } from "../src/session-jobs/index.ts";

class FakeClock {
	tasks = [];
	setTimeout(callback, delay) {
		const handle = { callback, delay, cleared: false };
		this.tasks.push(handle);
		return handle;
	}
	clearTimeout(handle) { handle.cleared = true; }
	run() {
		const tasks = this.tasks.splice(0);
		for (const task of tasks) if (!task.cleared) task.callback();
	}
}

const clock = new FakeClock();
const sent = [];
const errors = [];
let idle = false;
const delivery = new PiBoundaryDelivery({
	clock,
	host: {
		isIdle: () => idle,
		send: (message) => sent.push(message),
		reportError: (message) => errors.push(message),
	},
});
const render = (entries) => ({
	customType: "done",
	content: entries.map((entry) => entry.payload).join(","),
	display: true,
	details: { ids: entries.map((entry) => entry.id) },
});
delivery.enqueue({ id: "a", group: "test", payload: "A", render });
delivery.enqueue({ id: "b", group: "test", payload: "B", render });
clock.run();
assert.equal(sent.length, 0);
idle = true;
clock.run();
assert.equal(sent.length, 1);
assert.equal(sent[0].content, "A,B");
assert.equal(delivery.hasPending(), false);

delivery.enqueue({ id: "c", group: "test", payload: "C", render });
delivery.onSettled(true);
clock.run();
assert.equal(sent.length, 1);
assert.equal(delivery.onUserPrompt()?.content, "C");

delivery.enqueue({ id: "d", group: "test", payload: "D", render });
delivery.consume("d");
clock.run();
assert.equal(sent.length, 1);
assert.equal(errors.length, 0);
delivery.close();

const split = new PiBoundaryDelivery({
	clock: new FakeClock(),
	maxBytes: 3,
	host: { isIdle: () => false, send() {}, reportError: (message) => errors.push(message) },
});
split.enqueue({ id: "split-a", group: "split", payload: "A", render });
split.enqueue({ id: "split-b", group: "split", payload: "B", render });
split.enqueue({ id: "split-c", group: "split", payload: "C", render });
assert.equal(split.onUserPrompt()?.content, "A,B");
assert.equal(split.onUserPrompt()?.content, "C");

const overflowErrors = [];
const overflow = new PiBoundaryDelivery({
	clock: new FakeClock(),
	maxBytes: 3,
	host: { isIdle: () => false, send() {}, reportError: (message) => overflowErrors.push(message) },
});
overflow.enqueue({ id: "too-large", group: "overflow", payload: "LONG", render });
overflow.enqueue({ id: "small", group: "overflow", payload: "S", render });
assert.equal(overflow.onUserPrompt()?.content, "S");
assert.match(overflowErrors[0], /exceeds the delivery byte limit/);

const retryClock = new FakeClock();
const retryDelays = [];
let attempts = 0;
const retry = new PiBoundaryDelivery({
	clock: {
		setTimeout(callback, delay) {
			retryDelays.push(delay);
			return retryClock.setTimeout(callback, delay);
		},
		clearTimeout: (handle) => retryClock.clearTimeout(handle),
	},
	host: {
		isIdle: () => true,
		send() {
			attempts++;
			if (attempts < 4) throw new Error("send failed");
		},
		reportError() {},
	},
});
retry.enqueue({ id: "retry", group: "retry", payload: "R", render });
retryClock.run();
retryClock.run();
retryClock.run();
retryClock.run();
assert.deepEqual(retryDelays.slice(0, 4), [0, 1_000, 2_000, 4_000]);

const errorClock = new FakeClock();
const errorSent = [];
const errorGated = new PiBoundaryDelivery({
	clock: errorClock,
	host: { isIdle: () => true, send: (message) => errorSent.push(message), reportError() {} },
});
errorGated.onTurnBoundary("error");
errorGated.enqueue({ id: "after-error", group: "error", payload: "E", render });
errorClock.run();
assert.equal(errorSent.length, 0, "an errored turn must stay gated until a user prompt");
assert.equal(errorGated.onUserPrompt()?.content, "E");

const candidateErrors = [];
const candidateDelivery = new PiBoundaryDelivery({
	clock: new FakeClock(),
	host: { isIdle: () => false, send() {}, reportError: (message) => candidateErrors.push(message) },
});
const throwingRender = (entries) => {
	if (entries.length > 1) throw new Error("second candidate failed");
	return render(entries);
};
candidateDelivery.enqueue({ id: "healthy", group: "candidate", payload: "H", render: throwingRender });
candidateDelivery.enqueue({ id: "broken", group: "candidate", payload: "B", render: throwingRender });
assert.equal(candidateDelivery.onUserPrompt()?.content, "H");
assert.match(candidateErrors[0], /second candidate failed/);
console.log("PASS boundary delivery");
