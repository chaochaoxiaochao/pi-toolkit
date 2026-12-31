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

test("live partners stay within the limit when tasks wait for the user", async (t) => {
	const { service, dispatch, status } = await world(t);
	const ids = [];
	for (let i = 0; i < 8; i++) {
		const id = await dispatch(`task ${i}`);
		ids.push(id);
		for (let turn = 0; turn < 8 && status(id) !== "running"; turn++) {
			for (const agent of service.db.all("SELECT * FROM agents WHERE state='closed'")) service.db.update("agents", agent.id, { pane_id: null });
			service.fillSlots();
		}
		assert.equal(status(id), "running");
		service.db.update("agents", service.partner(service.task(id)).id, { pane_id: `p${id}` });
		assert.ok(live(service) <= 3, `${live(service)} live partners`);
		service.accept(service.partner(service.task(id)), `ask-${i}`, "ask", { question: "?", options: [{ label: "A", detail: "" }, { label: "B", detail: "" }], recommended: "A", reason: "" });
	}
	const session = service.partner(service.task(ids[0])).session_id;
	const { id } = service.pending(service.task(ids[0]), "choice")[0];
	service.answer({ id, option: "option-1" });
	assert.equal(service.partner(service.task(ids[0])).session_id, session, "the closed partner continues its own session");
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
