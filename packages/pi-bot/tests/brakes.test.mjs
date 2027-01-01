// Runaway protection: one report must never breed new tasks, and live terminals stay within the limit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchText, reportWake } from "../service/texts.mjs";
import { world } from "./world.mjs";

const live = (service) => service.db.get("SELECT COUNT(*) AS n FROM agents WHERE state='open' OR pane_id IS NOT NULL").n;

test("a wake about a task cannot dispatch; the user's words can", async (t) => {
	const { service, dispatch } = await world(t);
	const id = await dispatch("first");
	for (let i = 0; i < 50; i++) await assert.rejects(dispatch("again", {}, { spoke: false, tasks: [id] }), /不能派新任务/);
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM tasks").n, 1);
	await dispatch("the user asked", {}, { spoke: true, tasks: [id] });
	await dispatch("a schedule changed", {}, { spoke: false, tasks: [] });
});

test("agents that wait for the user take no place, and go on in their own session", async (t) => {
	const { service, dispatch, status } = await world(t), ids = [], agents = () => ids.map((id) => service.partner(service.task(id)));
	for (let i = 0; i < 8; i++) {
		const id = await dispatch(`task ${i}`);
		ids.push(id);
		assert.equal(status(id), "running");
		service.accept(service.partner(service.task(id)), `ask-${i}`, "ask", { question: "?", options: [{ label: "A", detail: "" }, { label: "B", detail: "" }], recommended: "A", reason: "" });
	}
	service.trimTabs();
	assert.equal(live(service), 5);
	const before = agents().map((agent) => agent.session_id);
	for (const id of ids) service.answer({ id: service.pending(service.task(id), "choice")[0].id, option: "option-1" });
	assert.deepEqual(ids.map(status), [...Array(3).fill("running"), ...Array(5).fill("queued")]);
	assert.deepEqual(agents().map((agent) => agent.session_id), before);
	assert.ok(agents().slice(0, 3).every((agent) => agent.state === "open"));
});

test("the bot is told which files were delivered", () => {
	const text = reportWake({ id: 1, title: "t", goal: "g" }, { id: 2, payload: { status: "done", summary: "s", files: ["/f/pelican.gif"] } }, { decisions: [] });
	assert.match(text, /交付的文件.*\/f\/pelican\.gif/, "or it sends the work back for them");
});

test("messages carry no stray values", () => {
	const task = { id: 1, title: "t", goal: "g", project: "p", readonly: 1 };
	const report = { id: 2, payload: { status: "done", headline: "h", summary: "s", verification: "", deviations: "" } };
	for (const text of [dispatchText(task), reportWake(task, report, { decisions: [] })]) assert.doesNotMatch(text, /^(false|0|undefined|null)$/m);
});
