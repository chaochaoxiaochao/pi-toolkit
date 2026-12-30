// Runaway protection. A fake Herdr and fake sessions: these tests never start Pi.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BotService } from "../service/bot-service.mjs";
import { dispatchText, reportWake } from "../service/texts.mjs";

const peer = { notify() {}, socket: { destroy() {} } };

async function world(t) {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-test-"));
	const repo = join(home, "repo");
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
	const service = new BotService({ home: join(home, "bot"), config: { maxPartners: 3, bot: {} }, session: "unused" });
	service.pump = () => {}; // no side effects: only the ledger's decisions are under test
	service.newAgent({ role: "main", state: "open" });
	service.links.set(service.mainAgent().id, { peer });
	await service.addProject({ name: "shop", dir: repo });
	t.after(() => { service.stopped = true; service.db.close(); rmSync(home, { recursive: true, force: true }); });
	let key = 0;
	const tool = (name, args) => service.tool(service.mainAgent(), { name, args, key: String(++key) }).text;
	const dispatch = (title) => { tool("task_dispatch", { project: "shop", title, goal: title }); return service.db.get("SELECT MAX(id) AS id FROM tasks").id; };
	return { service, tool, dispatch, status: (id) => service.task(id).status };
}
const live = (service) => service.db.get("SELECT COUNT(*) AS n FROM agents WHERE role='partner' AND (state='open' OR pane_id IS NOT NULL)").n;

test("a wake about a task cannot dispatch; the user's words can", async (t) => {
	const { service, dispatch } = await world(t);
	const id = dispatch("first");
	const link = service.links.get(service.mainAgent().id);
	link.wake = { id: 1, task_id: id };
	for (let i = 0; i < 50; i++) assert.throws(() => dispatch("again"), /不能派新任务/);
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM tasks").n, 1);
	link.wake.spoke = true;
	dispatch("the user asked");
	link.wake = { id: 2, task_id: null }; // a schedule
	dispatch("a schedule changed");
});

test("live partners stay within the limit when tasks wait for the user", async (t) => {
	const { service, tool, dispatch, status } = await world(t);
	const ids = [];
	for (let i = 0; i < 8; i++) {
		const id = dispatch(`task ${i}`);
		ids.push(id);
		for (let turn = 0; turn < 8 && status(id) !== "running"; turn++) {
			for (const agent of service.db.all("SELECT * FROM agents WHERE state='closed'")) service.db.update("agents", agent.id, { pane_id: null });
			service.fillSlots();
		}
		assert.equal(status(id), "running");
		service.db.update("agents", service.partner(service.task(id)).id, { pane_id: `p${id}` });
		assert.ok(live(service) <= 3, `${live(service)} live partners`);
		tool("ask_user", { task: id, question: "?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], recommended: "a", reason: "" });
	}
	const session = service.partner(service.task(ids[0])).session_id;
	const { id } = service.pending(service.task(ids[0]), "choice")[0];
	service.answer({ id, option: "a" });
	assert.equal(service.partner(service.task(ids[0])).session_id, session, "the closed partner continues its own session");
});

test("messages carry no stray values", () => {
	const task = { id: 1, title: "t", goal: "g", project: "p", readonly: 1 };
	const report = { id: 2, payload: { status: "done", summary: "s", verification: "", decisions: [], deviations: "", handoff: "" } };
	for (const text of [dispatchText(task, { name: "p" }), reportWake(task, report, { decisions: [], rules: [] })]) assert.doesNotMatch(text, /^(false|0|undefined|null)$/m);
});
