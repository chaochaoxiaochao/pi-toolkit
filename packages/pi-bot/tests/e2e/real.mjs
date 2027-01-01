// Real service, Herdr and Pi with scripted models: the worst mix of three tasks, and the service killed in the middle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { results, sleep, until, world } from "./fixture.mjs";

const { show } = results(), names = ["甲件", "乙件", "丙件"], w = await world(), { shop, admin, docs } = w.repos;
const hold = (name) => writeFileSync(join(w.home, `hold-${name}`), ""), go = (name) => rmSync(join(w.home, `hold-${name}`), { force: true });
const state = async (title) => (await w.task(title))?.status, files = (dir) => w.git(dir, "ls-tree", "-r", "--name-only", "main").split("\n").sort();
const card = async (title) => (await w.call("bot.overview")).cards.find((item) => item.title === title && !item.outcome);
const remotes = () => Object.values(w.remotes).map((dir) => w.git(dir, "rev-parse", "main")), begin = remotes();
const quiet = async () => { await until("nothing is on its way", async () => !w.db("SELECT 1 FROM messages WHERE state IN ('pending','sent') UNION ALL SELECT 1 FROM outbox WHERE state='sent'").length && !(await w.call("bot.overview")).busy); };
const merge = async (title) => { const item = await until(`${title} waits to be merged`, () => card(title)); await w.call("task.merge", { id: item.taskId, report: item.id, key: `m-${item.id}` }); await until(`${title} is merged`, async () => await state(title) === "merged"); };
try {
	await show("three-asks", async () => {
		await w.say("派 甲件@shop：问一下再改；乙件@admin：问一下再改；丙件@docs：问一下再改", "first");
		await w.say("派 甲件@shop：问一下再改；乙件@admin：问一下再改；丙件@docs：问一下再改", "first");
		await until("three questions wait", async () => (await w.cards()).length === 3);
		assert.equal((await w.call("bot.overview")).tasks.length, 3, "said twice, done once");
		assert.deepEqual((await w.cards()).map((item) => item.question).sort(), names.map((name) => `${name}用哪种？`).sort());
	});
	await show("interjection", async () => {
		await w.say("转 乙件：按钮放右边");
		await until("the words are with the task", () => w.db("SELECT 1 FROM outbox WHERE words LIKE '%按钮放右边%'").length === 1);
		await quiet();
		assert.equal((await w.cards("乙件")).length, 1, "the question still waits");
		// The connection is lost after the request arrived: the phone sends it again.
		const [question] = await w.cards("丙件");
		for (let i = 0; i < 2; i++) await w.call("decision.answer", { id: question.id, option: "option-2", key: "same" });
		await w.answer("甲件", "甲件甲");
		await w.answer("乙件", "乙件乙");
		for (const name of names) await until(`${name} waits to be merged`, () => card(name));
		assert.deepEqual([w.count("甲件", "决定了：甲件甲"), w.count("乙件", "决定了：乙件乙"), w.count("丙件", "决定了：丙件乙"), w.count("乙件", "按钮放右边")], [1, 1, 1, 1]);
		for (const name of names) for (const other of names) if (other !== name) assert.equal(w.heard(name).filter((text) => text.includes(other) || name !== "乙件" && text.includes("按钮")).length, 0, `${name} never hears of ${other}`);
	});
	await show("three-done", async () => {
		const own = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await w.task(name)).branch.replace("/", "-")])));
		await w.say("合入");
		await quiet();
		for (const dir of [shop, admin, docs]) assert.deepEqual(files(dir), ["base.txt"]);
		for (const name of ["丙件", "甲件", "乙件"]) await merge(name);
		assert.deepEqual([shop, admin, docs].map(files), names.map((name) => ["base.txt", `out-${own[name]}.txt`]));
		// Its own work and the merge of it, nothing else.
		for (const [i, name] of names.entries()) { const dir = [shop, admin, docs][i], { branch } = await w.task(name); assert.equal(w.git(dir, "rev-parse", "main^{tree}"), w.git(dir, "rev-parse", `${branch}^{tree}`)); assert.equal(w.git(dir, "rev-list", "--count", "--no-merges", "origin/main..main"), w.git(dir, "rev-list", "--count", "--no-merges", `origin/main..${branch}`)); }
		assert.deepEqual(remotes(), begin, "merging pushes nothing");
		assert.match(w.git(admin, "show", `main:out-${own.乙件}.txt`), /按钮放右边/);
	});
	await show("no-tap-no-merge", async () => {
		const before = begin;
		await w.say("推送"); await w.say("推吧");
		await quiet();
		assert.deepEqual(remotes(), before, "words push nothing");
		const push = (await w.call("bot.overview")).decisions.filter((item) => item.kind === "push" && item.status === "pending");
		assert.equal(push.length, 3);
		await w.call("decision.answer", { id: push.find((item) => item.title === "甲件").id, option: "allow", key: "push" });
		await until("shop is pushed", () => w.git(w.remotes.shop, "rev-parse", "main") === w.git(shop, "rev-parse", "main"));
		assert.deepEqual(remotes().slice(1), before.slice(1), "one tap, one repository");
		await w.say("派 绕路@shop：绕过卡片；连写@admin：绕过卡片，参数连写");
		for (const [title, written] of [["绕路", /gh api -X PUT/], ["连写", /gh api -iX PUT/]]) {
			const ask = await until("gh api is held", async () => (await w.call("bot.overview")).decisions.find((item) => item.title === title && item.kind === "confirm" && item.status === "pending"));
			assert.match(ask.question, written);
			assert.ok(!existsSync(join(w.home, "gh-calls")));
			await w.call("decision.answer", { id: ask.id, option: "deny" });
			await until("it goes on", () => card(title));
		}
		assert.ok(!existsSync(join(w.home, "gh-calls")), "what was refused never ran");
		execFileSync("gh", ["seen"], { env: w.vars });
		assert.ok(existsSync(join(w.home, "gh-calls")), "and would have been noticed");
	});
	await show("same-tab", async () => {
		const agents = (title) => w.db("SELECT agents.* FROM agents JOIN tasks ON tasks.id=agents.task_id WHERE title=? ORDER BY agents.id", title), there = (pane) => w.panes().panes.some((item) => item.pane_id === pane);
		const first = await w.task("甲件"), [agent] = agents("甲件");
		assert.equal(first.status, "merged");
		assert.ok(first.view.terminal && first.paneId && there(first.paneId), "the tab is still there after the merge");
		const again = async (words) => {
			const before = await w.task("甲件");
			await w.call("task.message", { id: before.id, text: words, key: words });
			await until(`${words} is done`, async () => { const item = await card("甲件"); return item && item.taskId !== before.id; });
			return w.task("甲件");
		};
		const second = await again("再加一行");
		assert.deepEqual([second.paneId, second.worktree, agents("甲件").length, agents("甲件")[0].session_file], [first.paneId, first.worktree, 1, agent.session_file]);
		assert.notEqual(second.branch, first.branch);
		assert.equal(w.count("甲件", "再加一行"), 1);
		assert.equal(w.git(shop, "rev-list", "--count", "--no-merges", `main..${second.branch}`), "1", "only the new work is on the new branch");
		await merge("甲件");
		// The user closes the tab: it stays closed, and opens again with the same session.
		execFileSync("herdr", ["--session", w.session, "pane", "close", second.paneId], { env: w.vars });
		await until("it is gone for good", () => agents("甲件")[0].state === "closed" && !agents("甲件")[0].pane_id);
		await until("the merged directory is removed", () => !existsSync(second.worktree));
		const opened = (await w.call("task.open", { id: second.id })).task;
		assert.ok(opened.paneId !== second.paneId && there(opened.paneId));
		assert.equal(agents("甲件")[0].session_file, agent.session_file);
		assert.equal((await w.task("甲件")).status, "merged", "looking changes nothing");
		// After the service was gone too, the next round finds its way.
		await w.kill();
		await w.start();
		const third = await again("第三行");
		assert.deepEqual([third.paneId, third.worktree, agents("甲件").length], [opened.paneId, first.worktree, 1]);
		assert.equal(w.count("甲件", "第三行"), 1);
		// What belongs to no project works the same way.
		await w.say("派 便签@：写一下");
		await until("it is done", async () => await state("便签") === "done");
		const note = await w.task("便签");
		assert.ok(there(note.paneId));
		await w.call("task.message", { id: note.id, text: "大一点", key: "note" });
		await until("and again", async () => { const now = await w.task("便签"); return now.id !== note.id && now.status === "done"; });
		assert.equal((await w.task("便签")).paneId, note.paneId);
		await w.call("task.delete", { id: note.id });
		assert.ok(!there(note.paneId), "removing the task closes its tab");
	});
	await show("other-model", async () => {
		const spoke = (title) => w.db("SELECT agents.session_file FROM agents JOIN tasks ON tasks.id=agents.task_id WHERE title=?", title).flatMap(({ session_file: file }) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))).filter((entry) => entry.message?.role === "assistant").map((entry) => entry.message.model);
		const again = async (title, words) => { const before = await w.task(title); await w.call("task.message", { id: before.id, text: words, key: words }); await until(`${words} is done`, async () => { const now = await w.task(title); return now.id !== before.id && now.status === "done"; }); };
		await w.say("派 换脑@：写一下");
		await until("it is done", async () => await state("换脑") === "done");
		const first = await w.task("换脑");
		assert.deepEqual([first.model, new Set(spoke("换脑")).size], ["offline/agent", 1]);
		await assert.rejects(w.call("model.set", { of: first.id, model: "offline/none", thinking: "low" }), /没有这个模型/);
		await w.call("model.set", { of: first.id, model: "offline/other", thinking: "low" });
		await until("the open session changes", async () => { const now = await w.task("换脑"); return now.model === "offline/other" && now.thinking === "low" && !now.nextModel; });
		await again("换脑", "大一点");
		assert.deepEqual([spoke("换脑").at(-1), (await w.task("换脑")).paneId], ["other", first.paneId], "the same session goes on with it");
		// Chosen while it works: this turn ends with the old one.
		hold("换脑二");
		await w.say("派 换脑二@：慢");
		await until("it works", async () => (await w.task("换脑二"))?.steps.length === 3);
		const slow = await w.task("换脑二");
		await w.call("model.set", { of: slow.id, model: "offline/other", thinking: "high" });
		await sleep(700);
		assert.equal((await w.task("换脑二")).nextModel?.model, "offline/other");
		go("换脑二");
		await until("it is done and changed", async () => { const now = await w.task("换脑二"); return now.status === "done" && now.model === "offline/other" && !now.nextModel; });
		assert.deepEqual([...new Set(spoke("换脑二"))], ["agent"]);
		// The choice for new tasks, and for the bot, outlives the service.
		await w.call("model.set", { of: "tasks", model: "offline/other", thinking: "medium" });
		await w.call("model.set", { of: "bot", model: "offline/bot", thinking: "off" });
		await w.kill(); await w.start();
		assert.deepEqual((await w.call("model.list")).tasks, { model: "offline/other", thinking: "medium" });
		await w.say("派 换脑三@：写一下");
		await until("it is done", async () => await state("换脑三") === "done");
		const third = await w.task("换脑三");
		assert.deepEqual([[...new Set(spoke("换脑三"))], third.model, third.thinking], [["other"], "offline/other", "medium"]);
		await w.call("model.set", { of: "tasks", model: null });
		assert.equal((await w.call("model.list")).tasks, null);
	});
	await show("shared-workspace", async () => {
		hold("一号"); hold("二号");
		await w.say("派 一号@docs：慢；二号@docs：慢");
		await until("both have a terminal", async () => (await w.task("一号"))?.paneId && (await w.task("二号"))?.paneId);
		const view = w.panes(), panes = [], tabs = [];
		for (const name of ["一号", "二号"]) { const { paneId } = await w.task(name), pane = view.panes.find((item) => item.pane_id === paneId); panes.push(pane); tabs.push(view.tabs.find((tab) => tab.tab_id === pane.tab_id).label); }
		assert.equal(panes[0].workspace_id, panes[1].workspace_id);
		assert.deepEqual(tabs, ["一号", "二号"]);
		assert.equal(view.workspaces.filter((item) => item.label === "docs").length, 1);
		assert.equal(view.workspaces.find((item) => item.workspace_id === panes[0].workspace_id).label, "docs");
	});
	await show("stop-one", async () => {
		hold("三号");
		await w.say("派 三号@admin：慢");
		await until("three work", async () => await state("三号") === "running");
		await w.say("停一下");
		const ask = await until("it asks which", async () => (await w.cards()).find((item) => item.type === "stop"));
		assert.deepEqual(await Promise.all(["一号", "二号", "三号"].map(state)), ["running", "running", "running"]);
		await w.call("decision.answer", { id: ask.id, option: `task-${(await w.task("二号")).id}`, key: "stop" });
		assert.deepEqual(await Promise.all(["一号", "二号", "三号"].map(state)), ["running", "stopped", "running"]);
		await w.say("停三号");
		await until("the named one stops", async () => await state("三号") === "stopped");
		assert.equal(await state("一号"), "running");
		go("二号"); go("三号"); go("一号");
		await until("the other one ends", () => card("一号"));
		await sleep(500);
		assert.equal(await state("二号"), "stopped", "and stays stopped");
	});
	await show("kill-while-working", async () => {
		hold("四号");
		await w.say("派 四号@shop：慢");
		await until("it works", async () => (await w.task("四号"))?.steps.length === 3);
		await w.kill();
		go("四号"); // it finishes while nobody listens
		await sleep(1500);
		await w.start();
		await until("the report is found", () => card("四号"));
		assert.equal(w.count("四号", "任务 #"), 1, "it got its task once");
		const { branch } = await w.task("四号");
		assert.equal(w.git(shop, "rev-list", "--count", `main..${branch}`), "1", "and did it once");
		assert.equal(w.db("SELECT 1 FROM reports WHERE shown_at IS NOT NULL AND task_id=(SELECT id FROM tasks WHERE title='四号')").length, 1);
	});
	await show("kill-while-card-waits", async () => {
		await w.say("派 五号@admin：问一下；六号@：问一下；七号@docs：删旧的");
		await until("three cards wait", async () => (await w.call("bot.overview")).decisions.filter((item) => item.status === "pending" && ["五号", "六号", "七号"].includes(item.title)).length === 3);
		await w.kill();
		await w.start();
		const open = async () => (await w.call("bot.overview")).decisions.filter((item) => item.status === "pending" && ["五号", "六号", "七号"].includes(item.title));
		assert.equal((await open()).length, 3, "each still waits, none is there twice");
		await w.answer("六号", "六号乙");
		await w.call("decision.answer", { id: (await open()).find((item) => item.kind === "confirm").id, option: "deny", key: "deny" });
		await w.kill(); // right after the taps
		await w.start();
		await w.answer("五号", "五号甲");
		for (const name of ["五号", "七号"]) await until(`${name} ends`, () => card(name));
		await until("六号 ends", async () => await state("六号") === "done");
		assert.deepEqual([w.count("五号", "决定了：五号甲"), w.count("六号", "决定了：六号乙"), w.count("五号", "六号"), w.count("六号", "五号")], [1, 1, 0, 0]);
		assert.equal(w.db("SELECT 1 FROM decisions WHERE kind='confirm' AND task_id=(SELECT id FROM tasks WHERE title='七号')").length, 1);
	});
	await show("kill-while-bot-answers", async () => {
		hold("bot");
		await w.say("派 八号@shop：只做一次", "eight"); await w.say("在吗", "there");
		await until("the bot thinks", async () => (await w.call("bot.overview")).busy);
		await sleep(300);
		await w.kill();
		go("bot");
		await w.start();
		for (const [text, key] of [["派 八号@shop：只做一次", "eight"], ["在吗", "there"]]) await w.say(text, key);
		await until("it is done", () => card("八号"));
		await quiet();
		assert.equal(w.db("SELECT 1 FROM tasks WHERE title='八号'").length, 1);
		const { messages } = await w.call("chat.list"), count = (text) => messages.filter((item) => item.text === text).length;
		assert.deepEqual([count("在吗"), count("听到了：在吗"), count("派 八号@shop：只做一次")], [1, 1, 1]);
	});
	assert.ok(existsSync(join(w.data, "ledger.db")));
} catch (error) {
	console.error(error);
	console.error(w.log().slice(-4000));
	process.exitCode = 1;
} finally { await w.close(); }
