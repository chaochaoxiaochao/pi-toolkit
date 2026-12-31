import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { danger, leavesTaskBranch, simpleCommands } from "../service/guard.mjs";
import { nextRun, parseWhen } from "../service/when.mjs";
import { doing } from "../service/texts.mjs";
import { BOT_TOOLS } from "../service/tools.mjs";
import { world } from "./world.mjs";

test("guard finds pushes and recursive deletes, not mentions of them", () => {
	const risky = {
		推送: ["git push", "git -C a push origin x", "cd a && git push", "bash -c 'git push'", "echo $(git push)", "timeout 5 git push", "if true; then git push; fi", "bash <<EOF\ngit push\nEOF", "/usr/bin/git push"],
		删除: ["rm -rf a", "rm -r a", "rm -fR a", "X=1 sudo rm -r a", "ls | xargs rm -rf", "find . -name x -delete", "git clean -fd", "git branch -D x", "git worktree remove x"],
		对外发送: ["npm publish", "gh pr create"],
	};
	for (const [what, commands] of Object.entries(risky)) for (const command of commands) assert.equal(danger(command), what, command);
	for (const command of ["echo 'git push'", 'git commit -m "fix git push; rm -rf x"', "rm -f a", "rm a/b", "git rm -rq a", "git branch -d x", "git clean -n", "cat > f <<EOF\nrm -rf x\nEOF\necho ok", "grep -r rm .", "git log --grep=push", "git stash push", "gh pr view 1"]) assert.equal(danger(command), undefined, command);
	assert.deepEqual(simpleCommands("a 'b c' \"d\" && e"), [["a", "b c", "d"], ["e"]]);
});

test("a partner stays on its task branch", () => {
	const place = { base: "main", worktree: "/bot/worktrees/1-shop", projects: ["/code/shop", "/code/shop/.git"] };
	for (const command of ["git switch main", "git checkout main && git merge bot/1", "git checkout -B main", "git branch -f main HEAD", "git branch -M main", "git update-ref refs/heads/main HEAD", "git fetch . HEAD:main", "git -C /code/shop merge bot/1", "cd /code/shop && git pull", "git --git-dir=/code/shop/.git commit -m x", "bash -c 'cd /code/shop; git reset --hard bot/1'"]) assert.ok(leavesTaskBranch(command, place), command);
	for (const command of ["git merge main", "git merge --no-edit main", "git reset --hard main", "git checkout main -- a.txt", "git checkout -b try", "git add -A && git commit -m 'switch main'", "git -C /code/shop log main", "cd /tmp/x && git init && git commit -m x", "git rebase main", "git fetch origin main", "cd src && git add ."]) assert.equal(leavesTaskBranch(command, place), undefined, command);
});

test("schedule times", () => {
	const monday = new Date(2027, 0, 4, 9, 0).getTime();
	assert.equal(nextRun("每天 9:00", monday - 1), monday);
	assert.equal(nextRun("每天 9:00", monday), new Date(2027, 0, 5, 9).getTime());
	assert.equal(nextRun("每周一 10:00", monday), new Date(2027, 0, 4, 10).getTime());
	assert.equal(nextRun("每周日 8:30", monday), new Date(2027, 0, 10, 8, 30).getTime());
	assert.equal(nextRun("每 30 分钟", monday), monday + 30 * 60_000);
	for (const bad of ["9:00", "每天 25:00", "每 0 分钟", "* * * * *"]) assert.throws(() => parseWhen(bad), /看不懂时间/);
});

test("the same held command never asks or runs twice", async (t) => {
	const { service, dispatch, status } = await world(t);
	const id = await dispatch("push"), agent = service.partner(service.task(id));
	const call = { command: "git push", cwd: "/x", danger: "推送", key: "call-1" };
	void service.confirm(agent, call);
	void service.confirm(agent, call); // the partner reconnected
	const cards = service.pending(service.task(id), "confirm");
	assert.equal(cards.length, 1);
	assert.equal(status(id), "awaiting_user");
	service.answer({ id: cards[0].id, option: "deny" });
	assert.equal(status(id), "running");
	assert.match((await service.confirm(agent, call)).text, /没有执行/, "a repeat after the answer gets the result");
	assert.deepEqual(service.decided(service.task(id)), [{ question: "git push", answer: "不允许" }], "the bot hears about it with the report");
	void service.confirm(agent, { ...call, key: "call-2" });
	assert.equal(service.pending(service.task(id), "confirm").length, 1, "a new call asks again");
});

test("a report the bot ignores is asked about once, then goes to the user", async (t) => {
	const { service, dispatch, status } = await world(t);
	const id = await dispatch("quiet"), agent = service.partner(service.task(id));
	service.accept(agent, "a1", "report", { status: "done", headline: "h", summary: "s", verification: "", deviations: "" });
	service.db.run("UPDATE outbox SET state='done'"); service.db.run("UPDATE reports SET state='waiting'");
	service.tell("wake", "look", { taskId: id, reportId: 1 });
	const report = service.waitingReport(service.task(id));
	service.chase(service.task(id), report);
	assert.equal(status(id), "reviewing");
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM messages WHERE dedupe LIKE 'nag-%'").n, 1);
	service.chase(service.task(id), report);
	assert.equal(status(id), "awaiting_user");
	const [card] = service.pending(service.task(id), "choice");
	service.answer({ id: card.id, option: "pass" });
	assert.equal(status(id), "awaiting_merge");
});

test("nobody but the user merges, answers or moves; a report cannot stop or remember", async (t) => {
	const { service, tool, dispatch, status } = await world(t), id = await dispatch("mine"), woken = { spoke: false, tasks: [id] };
	assert.ok(!BOT_TOOLS.some(({ name }) => /merge|push|send|prompt|answer|move/.test(name)));
	assert.throws(() => service.requestMerge(id), /不能合入/);
	await assert.rejects(tool("task_stop", { task: id }, woken), /用户说停/);
	await assert.rejects(tool("remember", { text: "x" }, woken), /用户说了/);
	await assert.rejects(tool("ask_which", { tasks: [id] }, woken), /用户刚说了话/);
	service.accept(service.partner(service.task(id)), "q", "ask", { question: "?", options: ["a", "b"], recommended: "a", reason: "r" });
	await assert.rejects(tool("task_reply", { task: id, text: "选 a" }, woken), /不能替用户说话/);
	assert.equal(status(id), "awaiting_user");
});

test("a choice typed in the chat answers its card only when it fits one; OK answers nothing", async (t) => {
	const { service, dispatch } = await world(t), a = await dispatch("A"), b = await dispatch("B"), open = () => [a, b].map((id) => service.pending(service.task(id), "choice").length);
	const ask = (id, options) => service.accept(service.partner(service.task(id)), `q${id}`, "ask", { question: "?", options, recommended: options[0], reason: "r" });
	ask(a, ["就要动图", "都行", "好"]); ask(b, ["跟随系统", "都行"]);
	let key = 0;
	const type = (text) => service.phone("chat.send", { text, key: String(++key) });
	for (const text of ["都行", "好", "可以", "动图吧"]) { await type(text); assert.deepEqual(open(), [1, 1], text); }
	await type("就要动图");
	assert.deepEqual(open(), [0, 1]);
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM messages WHERE kind='said'").n, 4, "the bot is not asked about the one that fits");
});

test("an answer can be changed while the agent is at it: before it read the old one, and after", async (t) => {
	const { service, dispatch, put } = await world(t), id = await dispatch("A"), texts = () => service.db.all("SELECT text FROM outbox WHERE state<>'dropped' ORDER BY id").slice(1).map(({ text }) => text.split("\n")[0]);
	service.accept(service.partner(service.task(id)), "q", "ask", { question: "?", options: ["甲", "乙", "丙"], recommended: "甲", reason: "r" });
	const [card] = service.pending(service.task(id), "choice"), change = (option, key) => service.phone("decision.change", { id: card.id, option, key });
	await assert.rejects(change("option-2", "0"), /不能再改/);
	await service.phone("decision.answer", { id: card.id, option: "option-1" });
	await change("option-2", "1"); await change("option-2", "1");
	assert.deepEqual(texts(), ["用户决定了：乙"], "the first answer never gets there");
	service.db.run("UPDATE outbox SET state='done' WHERE state='pending'");
	await change("option-3", "2");
	assert.deepEqual(texts(), ["用户决定了：乙", "用户改主意了，现在选：丙"]);
	put(id, "done");
	await assert.rejects(change("option-1", "3"), /不能再改/);
});

test("words that are taken back after they were read are taken back in words; one sentence about two things splits", async (t) => {
	const { service, tool, dispatch } = await world(t), a = await dispatch("A"), b = await dispatch("B"), c = await dispatch("C"), last = (id) => service.db.get("SELECT text FROM outbox WHERE task_id=? AND state<>'dropped' ORDER BY id DESC", id).text;
	await service.phone("chat.send", { text: "都改蓝", key: "k" });
	const message = service.db.get("SELECT MAX(id) AS id FROM messages").id, turn = { said: "都改蓝", message };
	for (const id of [a, b]) await tool("task_reply", { task: id, text: "改蓝" }, turn);
	await tool("task_reply", { task: a, text: "改蓝" }, turn);
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM outbox WHERE task_id=? AND words IS NOT NULL", a).n, 1, "the same words go to a task once");
	service.db.run("UPDATE outbox SET state='done'");
	await assert.rejects(service.phone("chat.move", { message, task: c }), /先选/);
	await service.phone("chat.move", { message, from: a, task: c, key: "m" });
	assert.match(last(a), /撤回/);
	assert.match(last(c), /改蓝/);
	assert.deepEqual((await service.phone("chat.list", {})).routes.map(({ taskId }) => taskId), [b, c]);
	await service.phone("chat.move", { message, from: b, key: "n" });
	const wake = service.db.get("SELECT * FROM messages ORDER BY id DESC");
	assert.deepEqual([wake.kind, wake.origin], ["wake", message]);
	const made = await dispatch("新的", {}, { spoke: false, tasks: [], message: wake.origin });
	assert.deepEqual((await service.phone("chat.list", {})).routes.map(({ taskId, how }) => [taskId, how]), [[c, "continue"], [made, "new"]]);
});

test("asking which one: the card takes the words where the user says", async (t) => {
	const { service, tool, dispatch } = await world(t), a = await dispatch("A"), b = await dispatch("B");
	await service.phone("chat.send", { text: "大一点", key: "k" });
	const message = service.db.get("SELECT MAX(id) AS id FROM messages").id, turn = { said: "大一点", message };
	await tool("ask_which", { tasks: [a, b] }, turn);
	await assert.rejects(tool("ask_which", { tasks: [a] }, turn), /已经问过/);
	const card = service.db.get("SELECT * FROM decisions WHERE status='pending'");
	await service.phone("decision.answer", { id: card.id, option: `task-${b}` });
	assert.deepEqual((await service.phone("chat.list", {})).routes.map(({ taskId, how }) => [taskId, how]), [[b, "continue"]]);
	assert.equal(service.unread(service.task(a)), false);
	assert.equal(service.unread(service.task(b)), true);
});

test("a new session starts with what is known and keeps what was not read yet; the next version follows the choice", async (t) => {
	const { service, home, dispatch, put } = await world(t), id = await dispatch("A"), file = join(home, "s.jsonl"), partner = () => service.partner(service.task(id));
	writeFileSync(file, "{}");
	service.db.run("UPDATE agents SET started=1, session_file=?", file);
	service.db.run("UPDATE outbox SET state='done'");
	await service.phone("task.message", { id, text: "圆角大一点" });
	const old = partner().id;
	await service.phone("task.session", { id, action: "new", key: "1" }); await service.phone("task.session", { id, action: "new", key: "1" });
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM agents").n, 2);
	assert.equal(service.agent(old).state, "closed");
	const got = service.db.all("SELECT text FROM outbox WHERE agent_id=? AND state='pending' ORDER BY id", partner().id).map(({ text }) => text);
	assert.match(got[0], /目标：A[\s\S]*不要重做/);
	assert.match(got[1], /圆角大一点/);
	assert.equal(got.length, 2);
	service.db.run("UPDATE agents SET session_file=?", file);
	put(id, "done");
	await service.phone("task.session", { id, action: "new" });
	const { task } = await service.phone("task.message", { id, text: "再改" });
	assert.equal(service.partner(service.task(task)).session_file, null);
	assert.deepEqual((await service.phone("chat.list", { task: id })).log.filter(({ kind }) => kind === "event").at(-1).text, "新会话，带上了之前的摘要");
	assert.ok(!(await service.phone("bot.overview", {})).tasks.some((item) => item.id === id), "the list shows the latest version only");
});

test("what the bot remembered can be taken back from the card", async (t) => {
	const { service, tool } = await world(t);
	await tool("remember", { text: "圆角", project: "shop" }); await tool("remember", { text: "叫我老马" });
	const cards = service.db.all("SELECT * FROM decisions WHERE kind='memory' ORDER BY id");
	assert.equal(cards.length, 2);
	assert.deepEqual([(await service.phone("project.get", { name: "shop" })).memory, service.persona.memory()], [["圆角"], ["叫我老马"]]);
	for (const { id } of cards) await service.phone("memory.undo", { id });
	assert.deepEqual([(await service.phone("project.get", { name: "shop" })).memory, service.persona.memory()], [[], []]);
});
test("a tool call that a crash repeats is done once", async (t) => {
	const { service, tool } = await world(t), call = { project: "shop", title: "once", goal: "g" };
	const first = await tool("task_dispatch", call, { key: "same" });
	assert.equal(await tool("task_dispatch", call, { key: "same" }), first);
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM tasks").n, 1);
});

test("small things get a directory, and never one inside a project or the bot's own files", async (t) => {
	const { service, home, repo, dispatch } = await world(t), free = { project: undefined };
	const own = service.task(await dispatch("做个页面", { ...free, name: "Pelican Page!" }));
	assert.equal(own.dir, join(service.home, "files", "pelican-page"));
	assert.equal(own.branch, null);
	assert.notEqual(service.task(await dispatch("again", { ...free, name: "pelican-page" })).dir, own.dir, "two tasks do not share a directory by accident");
	assert.equal(service.task(await dispatch("same place", { ...free, dir: own.dir })).dir, own.dir, "but one may go on where another ended");
	assert.equal(service.task(await dispatch("there", { ...free, dir: join(home, "there") })).dir, join(home, "there"));
	for (const dir of [repo, join(repo, "docs"), service.home, join(service.home, "workspace")]) await assert.rejects(dispatch("bad", { ...free, dir }), /项目|自己用/, dir);
	await assert.rejects(dispatch("both", { dir: "/tmp/x" }), /不能填 dir/);
	assert.match(service.taskIntro(service.partner(own)).branch.worktree, /pelican-page$/);
});

test("the phone sees what a working partner does, not what it did", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("fix");
	const task = service.task(id), partner = service.partner(task);
	service.db.update("agents", partner.id, { state: "open" });
	service.links.set(partner.id, { peer: { notify() {} }, busy: true });
	const says = (tool, input) => service.fromAgent(service.partner(task), "doing", { text: doing(tool, input) });
	const seen = () => service.taskView(service.task(id)).doing;
	const before = service.chatRevision;
	assert.equal(seen(), null);
	await says("bash", { command: "cd /w && API_TOKEN=secret-123 npm test" });
	assert.equal(seen(), "正在跑测试或检查", "a command never leaves the computer: it can hold a password");
	for (const command of ["curl -H 'Authorization: secret-123' x", "git commit -m secret-123", "make secret-123"]) assert.doesNotMatch(doing("bash", { command }), /secret/);
	await says("edit", { path: "/w/src/coupon.mjs" });
	assert.equal(seen(), "正在改 coupon.mjs");
	assert.equal(service.chatRevision, before, "phones are not woken for every call");
	await service.fromAgent(service.partner(task), "doing", { text: "" });
	assert.equal(seen(), "", "a call that ended is not shown any more");
	service.links.get(partner.id).busy = false;
	assert.equal(seen(), null);
	clearTimeout(service.doingTimer);
});

test("a tap on an old card does not decide about a newer report; old open tasks stay on the phone", async (t) => {
	const { service, dispatch, status, put } = await world(t), id = await dispatch("first");
	const report = () => service.db.insert("reports", { task_id: id, agent_id: service.partner(service.task(id)).id, attempt_id: String(Math.random()), kind: "report", payload: { summary: "x" }, state: "handled", created_at: 1 });
	const old = report();
	report();
	put(id, "awaiting_merge");
	assert.throws(() => service.sameReport(id, old), /新的结果/);
	assert.equal(status(id), "awaiting_merge");
	for (let i = 0; i < 101; i++) put(await dispatch(`later ${i}`), "stopped");
	assert.ok((await service.phone("bot.overview", {})).tasks.some((task) => task.id === id));
});

test("a partner that waits for its reviewer is not taken for one that stopped", async (t) => {
	const { service, dispatch, status, put } = await world(t), id = await dispatch("fix");
	const partner = service.partner(service.task(id));
	service.db.update("agents", partner.id, { state: "open" });
	service.links.set(partner.id, { peer: { notify() {} }, busy: true });
	service.herdr.snapshot = async () => ({ agents: [] });
	const idle = (waiting) => service.fromAgent(partner, "activity", { busy: false, waiting });
	const later = async (minutes) => { const now = Date.now; Date.now = () => now() + minutes * 60_000; try { await service.watchPartners(); } finally { Date.now = now; } };
	await idle(true);
	assert.equal(service.taskView(service.task(id)).doing, "在等帮手");
	await later(10);
	assert.equal(status(id), "running");
	await later(31); // it never came back
	assert.equal(status(id), "unconfirmed");
	put(id, "running");
	await idle(false);
	await later(10);
	assert.equal(status(id), "unconfirmed");
	clearTimeout(service.doingTimer);
});

test("finished tasks and schedules can be deleted; live tasks are refused", async (t) => {
	const { service, dispatch, put } = await world(t), liveId = await dispatch("active"), doneId = await dispatch("finished");
	put(doneId, "done");
	await assert.rejects(() => service.phone("task.delete", { id: liveId }), /还没结束/);
	await service.phone("task.delete", { id: doneId });
	const overview = await service.phone("bot.overview", {});
	assert.ok(overview.tasks.some((task) => task.id === liveId));
	assert.ok(!overview.tasks.some((task) => task.id === doneId));
	assert.equal(service.db.get("SELECT 1 FROM agents WHERE task_id=?", doneId), undefined);

	const sid = service.db.insert("schedules", { title: "看 CI", when_text: "每天 9:00", script: "git status", prompt: "p", project: "shop", next_run_at: 0 });
	await service.phone("schedule.delete", { id: sid });
	assert.equal(service.db.get("SELECT 1 FROM schedules WHERE id=?", sid), undefined);
	await assert.rejects(() => service.phone("schedule.delete", { id: sid }), /没有定时/);
});
