import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BotService } from "../service/bot-service.mjs";
import { danger, leavesTaskBranch, simpleCommands } from "../service/guard.mjs";
import { names, saysAll } from "../service/names.mjs";
import { nextRun, parseWhen } from "../service/when.mjs";
import { doing } from "../service/texts.mjs";
import { BOT_TOOLS } from "../service/tools.mjs";
import { world } from "./world.mjs";

test("guard finds pushes and recursive deletes, not mentions of them", () => {
	const risky = {
		推送: ["git push", "git -C a push origin x", "cd a && git push", "bash -c 'git push'", "echo $(git push)", "timeout 5 git push", "if true; then git push; fi", "bash <<EOF\ngit push\nEOF", "/usr/bin/git push"],
		删除: ["rm -rf a", "rm -r a", "rm -fR a", "X=1 sudo rm -r a", "ls | xargs rm -rf", "find . -name x -delete", "git clean -fd", "git branch -D x", "git worktree remove x"],
		对外发送: ["npm publish", "gh pr create", "gh api graphql -f query=\"$query\"", "gh api graphql -F query=@m.graphql", "gh workflow run x"],
	};
	for (const [what, commands] of Object.entries(risky)) for (const command of commands) assert.equal(danger(command), what, command);
	for (const command of ["echo 'git push'", 'git commit -m "fix git push; rm -rf x"', "rm -f a", "rm a/b", "git rm -rq a", "git branch -d x", "git clean -n", "cat > f <<EOF\nrm -rf x\nEOF\necho ok", "grep -r rm .", "git log --grep=push", "git stash push", "gh pr view 1", "gh api graphql -f query='query($o: String!) { x }' -f o=a", "gh api graphql -f query='{ viewer { login } }'"]) assert.equal(danger(command), undefined, command);
	assert.deepEqual(simpleCommands("a 'b c' \"d\" && e"), [["a", "b c", "d"], ["e"]]);
});

test("no way of writing it gets a merge through gh or curl without a card", () => {
	const merge = "repos/o/r/pulls/1/merge";
	for (const command of [
		`gh api -iX PUT ${merge}`, `gh api -iXPUT ${merge}`, `gh api -iX=PUT ${merge}`, `gh api ${merge} -iX PUT`, `gh api -X=PUT ${merge}`, `gh api -Xput ${merge}`, `gh api --method PUT ${merge}`, `gh api -iq .sha -X PUT ${merge}`, `gh api -q .sha -iX PUT ${merge}`,
		"gh api repos/o/r/merges -if base=main -f head=x", "gh api repos/o/r/merges -iFbase=main", "gh api -i repos/o/r/merges --input=x.json", "gh api graphql -if query='mutation { x }'", "gh api /graphql -f query='mutation { x }'", "gh api graphql -f query='{ a }' -f query='mutation { x }'",
		"gh api $ARGS", `gh api "$FLAG" ${merge}`, `gh api $(echo -XPUT) ${merge}`, `gh api --unknown x ${merge}`, "echo x | xargs gh api", `gh -X PUT api ${merge}`, "gh -R o/r pr merge 1", "gh pr -R o/r merge 1", "gh alias set m 'api -X PUT'", "gh m 1", "gh extension install x", "gh secret set A",
		`env A=1 gh api -iX PUT ${merge}`, `bash -c "gh api -iX PUT ${merge}"`, `curl -sX PUT https://api.github.com/${merge}`, `curl -sXPUT https://api.github.com/${merge}`, `curl -sSd '{}' https://api.github.com/${merge}`, `curl --request PUT https://api.github.com/${merge}`,
	]) assert.ok(danger(command), command);
	for (const command of [
		"gh api repos/o/r/pulls/1", "gh api -i repos/o/r/pulls/1", "gh api -iX GET search/issues -f q=x", "gh api -X=GET search/issues -f q=x", "gh api --method=GET x", "gh api -iq '.[] | select(.a == \"-X PUT\")' repos/o/r/releases", "gh api -H 'Accept: application/json' --paginate repos/$OWNER/r/releases -t '{{.x}}'",
		"gh api graphql --paginate -f query='query($o: String!) { x }' -F o=a", "gh pr list --search merge", "gh run watch 1", "gh run download 1", "gh search issues x", "gh auth status", "gh --version", "gh pr diff 1 --help",
		"curl -fsSL https://api.github.com/repos/o/r/releases", "curl -sX GET https://api.github.com/x", "curl -sd x http://localhost:1",
	]) assert.equal(danger(command), undefined, command);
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

test("which words name a task: all of the name, one task only, and never when something is to go on", () => {
	const live = [{ id: 1, title: "登录接口", project: "shop", aliases: ["商城"], goal: "修登录接口" }, { id: 2, title: "文档", project: "", goal: "补文档" }, { id: 3, title: "CI 为什么红", project: "pi-toolkit", aliases: ["工具箱"], goal: "查 CI" }];
	const hit = (said, quote = said) => live.filter((task) => names(said, quote, task, live)).map((task) => task.id);
	for (const [said, quote, ids] of [["停登录接口", "登录接口", [1]], ["把登录的停了", "登录", [1]], ["停商城那个", "商城那个", [1]], ["CI 不用查了，停掉", "CI", [3]], ["把查 CI 的停了", "查 CI 的", [3]], ["工具箱的先停", "工具箱的", [3]]]) assert.deepEqual(hit(said, quote), ids, said);
	for (const [said, quote] of [["停登录页", "登录页"], ["停登录页", "登录"], ["停一下", "停一下"], ["停第二个", "第二个"], ["别停登录接口", "登录接口"], ["停文档，登录接口继续", "登录接口"], ["除了文档都停", "文档"], ["停登录接口", "文档"]]) assert.deepEqual(hit(said, quote), [], said);
	for (const said of ["全部停下", "都停了吧", "所有的都停"]) assert.equal(saysAll(said), true, said);
	for (const said of ["不要全部停下", "别都停", "除了文档全部停下", "停一下"]) assert.equal(saysAll(said), false, said);
});

test("words that settle something do it only on the card they belong to", async (t) => {
	const { service, tool, dispatch, status } = await world(t), a = await dispatch("A"), b = await dispatch("B");
	service.send(service.partner(service.task(a)), "go", a);
	service.modelError(service.partner(service.task(a)), "quota");
	await service.phone("chat.send", { text: "停下", key: "1" });
	assert.deepEqual([status(a), status(b)], ["awaiting_user", "running"], "the choice of an error card is not an answer to type");
	await tool("task_stop", { all: true }, { said: "不要全部停下" }).catch(() => {});
	assert.deepEqual([status(a), status(b)], ["awaiting_user", "running"]);
});

test("a retry after a model error is a new turn, also when another task took the terminal meanwhile", async (t) => {
	const { service, dispatch, status } = await world(t), id = await dispatch("A"), partner = service.partner(service.task(id)), rows = () => service.db.all("SELECT id, text, state FROM outbox WHERE task_id=? ORDER BY id", id);
	const retry = async () => service.phone("decision.answer", { id: service.pending(service.task(id), "choice")[0].id, option: "retry" });
	service.modelError(partner, "Unknown model"); // never reached the session
	await retry();
	assert.deepEqual(rows().map(({ state }) => state), ["pending"]);
	service.db.run("UPDATE outbox SET state='done'");
	service.modelError(partner, "quota");
	service.db.update("agents", partner.id, { state: "closed", pane_id: null });
	await retry();
	assert.equal(rows().length, 2);
	assert.match(rows()[1].text, /接着做/);
	assert.deepEqual([status(id), service.agent(partner.id).state], ["running", "open"]);
});

test("a finished task goes on with the same agent, which hears of the new round before its words", async (t) => {
	const { service, home, dispatch, put, status } = await world(t), id = await dispatch("A"), agent = service.partner(service.task(id)), file = join(home, "s.jsonl"), got = [];
	writeFileSync(file, "{}");
	const dir = await service.worktree(service.task(id), service.project("shop"));
	service.db.update("agents", agent.id, { started: 1, session_file: file, pane_id: "p" });
	service.db.run("UPDATE outbox SET state='done'");
	const link = { task: id, activeAt: 0, peer: { notify: (method, params) => got.push([method, params]) } };
	service.links.set(agent.id, link);
	put(id, "merged");
	let task = id;
	for (let round = 0; round < 6; round++) {
		got.length = 0;
		({ task } = await service.phone("task.message", { id: task, text: `再改 ${round}` }));
		const now = service.partner(service.task(task));
		assert.deepEqual([now.id, now.session_file, now.pane_id, now.state, status(task)], [agent.id, file, "p", "open", "running"]);
		service.deliver(agent.id);
		assert.equal(got.length, 0, "its directory is not ready yet");
		await service.syncAgent(agent.id);
		service.deliver(agent.id);
		assert.deepEqual(got.map(([method]) => method), ["ready", "deliver"]);
		const { branch } = service.task(task);
		assert.deepEqual([got[0][1].task.id, got[0][1].task.branch.worktree, service.task(task).worktree], [task, dir, dir]);
		assert.notEqual(branch, service.task(id).branch);
		assert.equal(execFileSync("git", ["-C", dir, "branch", "--show-current"], { encoding: "utf8" }).trim(), branch);
		// A report it wrote before it read the new words is not about them.
		service.accept(now, `early-${round}`, "report", { status: "done", summary: "s" });
		assert.equal(status(task), "running");
		service.db.run("UPDATE outbox SET state='done'");
		put(task, "merged");
	}
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM agents").n, 1, "however often and fast it goes on");
	assert.equal(service.attemptDir(service.agent(agent.id)), join(service.home, "tasks", String(task), "attempts", String(agent.id)), "nothing was written yet");
	mkdirSync(join(service.home, "tasks", String(id), "attempts", String(agent.id)), { recursive: true });
	assert.equal(service.attemptDir(service.agent(agent.id)), join(service.home, "tasks", String(id), "attempts", String(agent.id)), "the place it was told when it started");
});

test("a running session that Pi has not stored yet goes on too; one that is gone does not", async (t) => {
	const { service, home, dispatch, put } = await world(t);
	for (const running of [true, false]) {
		const id = await dispatch(running ? "A" : "B"), agent = service.partner(service.task(id));
		await service.worktree(service.task(id), service.project("shop"));
		service.db.update("agents", agent.id, { started: 1, session_file: join(home, "not-yet.jsonl"), pane_id: "p" });
		if (running) service.links.set(agent.id, { task: id, activeAt: 0, peer: { notify() {}, socket: { destroy() {} } } });
		put(id, "merged");
		const { task } = await service.phone("task.message", { id, text: "again" });
		assert.equal(service.partner(service.task(task)).id === agent.id, running);
	}
});

test("a session that goes on is not told again what it knows; one that does not know it is", async (t) => {
	const { service, home, dispatch, put } = await world(t), file = join(home, "s.jsonl");
	writeFileSync(file, "{}");
	const next = async ({ status = "done", heard = true, fresh = false, readonly = true }) => {
		const id = await dispatch("old goal", { readonly }), agent = service.partner(service.task(id));
		if (!readonly) await service.worktree(service.task(id), service.project("shop"));
		service.db.update("agents", agent.id, { started: 1, session_file: file });
		if (heard) service.db.run("UPDATE outbox SET state='done'");
		service.accept(agent, `r${id}`, "report", { status: "done", headline: "old result", summary: "big diagram" });
		put(id, status);
		if (fresh) await service.phone("task.session", { id, action: "new" });
		const { task } = await service.phone("task.message", { id, text: "new wish" });
		const { text } = service.db.get("SELECT text FROM outbox WHERE task_id=? ORDER BY id", task);
		assert.match(text, /new wish[\s\S]*task_plan[\s\S]*task_report/);
		assert.doesNotMatch(text, /\n\n\n|undefined|false/);
		return text;
	};
	const known = /目标：|old result|big diagram/, same = await next({});
	assert.doesNotMatch(same, known);
	assert.doesNotMatch(same, /上次的情况/);
	const merged = await next({ status: "merged", readonly: false });
	assert.match(merged, /已经合入[\s\S]*换了新分支/);
	assert.doesNotMatch(merged, known);
	for (const how of [{ heard: false }, { fresh: true }]) assert.match(await next(how), /目标：old goal[\s\S]*old result[\s\S]*big diagram/, JSON.stringify(how));
});

test("another model goes on in a copy of the session", async (t) => {
	const { service, tool, home, dispatch, put } = await world(t), id = await dispatch("A"), old = service.partner(service.task(id)), file = join(home, "s.jsonl");
	writeFileSync(file, "{}");
	service.db.update("agents", old.id, { started: 1, session_file: file });
	put(id, "done");
	await tool("task_dispatch", { title: "A", goal: "again", continues: id, model: "a/b" });
	const next = service.partner(service.newest(service.task(id)));
	assert.notEqual(next.id, old.id);
	assert.deepEqual([next.session_file, next.started, service.agent(old.id).state], [file, 0, "closed"]);
});

test("a task is removed only when its terminal is gone", async (t) => {
	const { service, dispatch, put } = await world(t), id = await dispatch("A"), agent = service.partner(service.task(id));
	service.db.update("agents", agent.id, { pane_id: "p" });
	put(id, "done");
	let asked = 0;
	service.pump = () => { asked++; if (service.agent(agent.id)?.state === "closed") service.db.update("agents", agent.id, { pane_id: null }); };
	await service.phone("task.delete", { id });
	assert.ok(asked);
	assert.deepEqual([service.db.get("SELECT 1 FROM tasks"), service.db.get("SELECT 1 FROM agents")], [undefined, undefined]);
});

test("a new session gets what the old one had not confirmed, once, and a later change replaces it", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("A"), now = () => service.partner(service.task(id));
	service.db.run("UPDATE agents SET started=1"); service.db.run("UPDATE outbox SET state='done'");
	await service.phone("task.message", { id, text: "圆角" });
	service.db.run("UPDATE outbox SET state='sent' WHERE words='圆角'");
	service.accept(now(), "q", "ask", { question: "哪种？", options: ["甲", "乙"], recommended: "甲", reason: "r" });
	const [card] = service.pending(service.task(id), "choice");
	await service.phone("decision.answer", { id: card.id, option: "option-1" });
	await service.phone("task.session", { id, action: "new" });
	const got = () => service.db.all("SELECT text FROM outbox WHERE agent_id=? AND state='pending' ORDER BY id", now().id).map(({ text }) => text);
	assert.equal(got().filter((text) => text.includes("圆角")).length, 1);
	assert.equal(got().filter((text) => text.includes("甲")).length, 1);
	await service.phone("decision.change", { id: card.id, option: "option-2" });
	assert.deepEqual([got().filter((text) => text.includes("甲")).length, got().filter((text) => text.includes("乙")).length], [0, 1]);
});

test("a reconnect takes nothing that still waits inside Pi for read", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("A"), partner = service.partner(service.task(id)), state = () => service.db.get("SELECT state FROM outbox WHERE words='圆角'").state;
	await service.phone("task.message", { id, text: "圆角" });
	service.db.run("UPDATE outbox SET state='sent'");
	const row = service.db.get("SELECT id FROM outbox WHERE words='圆角'").id, peer = { notify() {}, socket: { destroy() {} } };
	service.hello(partner, { sessionFile: null, sessionId: "s", idle: false, delivered: [row - 1], queued: [row] }, peer);
	assert.equal(state(), "sent");
	assert.equal(service.unread(service.task(id)), true);
	await service.fromAgent(partner, "activity", { busy: false, lost: [row] });
	assert.equal(state(), "pending");
	clearTimeout(service.doingTimer);
});

test("moving words: other wishes stay, the same words arrive once, and what was read counts no more", async (t) => {
	const { service, tool, dispatch, status } = await world(t), live = (id) => service.db.all("SELECT words FROM outbox WHERE task_id=? AND words IS NOT NULL AND state<>'dropped'", id).map(({ words }) => words);
	const say = async (text) => { await service.phone("chat.send", { text, key: text }); return service.db.get("SELECT MAX(id) AS id FROM messages").id; };
	const first = await say("做个网页"), a = await dispatch("网页", {}, { said: "做个网页", message: first }), b = await dispatch("B");
	await service.phone("task.message", { id: a, text: "标题居中" });
	await service.phone("chat.move", { message: first, task: b });
	assert.notEqual(status(a), "stopped", "it has something else to do");
	assert.deepEqual(live(a), ["标题居中"]);
	const both = await say("都用蓝色"), turn = { said: "都用蓝色", message: both };
	for (const id of [a, b]) await tool("task_reply", { task: id, text: "都用蓝色" }, turn);
	await service.phone("chat.move", { message: both, from: a, task: b });
	assert.equal(live(b).filter((words) => words === "都用蓝色").length, 1);
	await assert.rejects(tool("task_reply", { task: a, text: "都用蓝色" }, turn), /自己改过/, "a late call of the same turn does not undo it");
	const read = await say("加边框");
	await tool("task_reply", { task: a, text: "加边框" }, { said: "加边框", message: read });
	service.db.run("UPDATE outbox SET state='done'");
	await service.phone("chat.move", { message: read, task: b });
	assert.ok(!live(a).includes("加边框"));
	assert.equal(service.unread(service.task(a)), true, "a report counts only after it read that");
});

test("words that lose their only reason to go on have the finished work reported again", async (t) => {
	const { service, tool, dispatch, put, status } = await world(t), a = await dispatch("A"), b = await dispatch("B");
	service.db.run("UPDATE outbox SET state='done'");
	service.db.insert("reports", { task_id: a, agent_id: 1, attempt_id: "r", kind: "report", payload: { status: "done", headline: "h", summary: "s" }, state: "handled", shown_at: 1, created_at: 1 });
	put(a, "awaiting_merge");
	await service.phone("chat.send", { text: "大一点", key: "k" });
	const message = service.db.get("SELECT MAX(id) AS id FROM messages").id;
	await tool("task_reply", { task: a, text: "大一点" }, { said: "大一点", message });
	await service.phone("chat.move", { message, task: b });
	assert.equal(status(a), "running");
	assert.match(service.db.get("SELECT text FROM outbox WHERE task_id=? AND state='pending'", a).text, /再汇报一次/);
});

test("deleting a task the bot is at does not hold up what comes after; a repeated typed answer stays harmless", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("A"), ends = [], said = [];
	service.accept(service.partner(service.task(id)), "q", "ask", { question: "?", options: ["就这个", "乙"], recommended: "乙", reason: "r" });
	await service.phone("chat.send", { text: "就这个", key: "typed" });
	service.bot = { ...service.bot, say: async (_c, message) => { said.push(message.text); return { id: message.id }; }, answered: () => new Promise((done) => ends.push(done)) };
	service.tell("wake", "报告", { taskId: id });
	service.tell("wake", "后面的");
	await BotService.prototype.talk.call(service);
	await service.phone("task.stop", { id }); await service.phone("task.delete", { id });
	ends[0](undefined);
	await new Promise((done) => setTimeout(done, 20));
	await BotService.prototype.talk.call(service);
	assert.ok(said.includes("后面的"));
	const count = service.db.get("SELECT COUNT(*) AS n FROM messages").n;
	await service.phone("chat.send", { text: "就这个", key: "typed" });
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM messages").n, count);
});

test("a task never goes on in another project, and another repository under a name starts with nothing", async (t) => {
	const { service, home, tool, dispatch, put } = await world(t), id = await dispatch("A"), other = join(home, "other");
	execFileSync("git", ["init", "-q", "-b", "main", other]);
	execFileSync("git", ["-C", other, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
	await service.addProject({ name: "other", dir: other });
	await tool("remember", { text: "圆角", project: "shop" });
	put(id, "done");
	await assert.rejects(dispatch("B", { project: "other", continues: id }), /另一个项目/);
	await assert.rejects(tool("task_dispatch", { title: "C", goal: "g", dir: join(home, "x"), project: undefined, continues: id }), /project/);
	await service.addProject({ name: "shop", dir: other });
	assert.deepEqual((await service.phone("project.get", { name: "shop" })).memory, []);
	await assert.rejects(service.phone("task.message", { id, text: "再改" }), /另一个项目/);
});

test("the bot can look at one task and at all of them", async (t) => {
	const { tool, dispatch } = await world(t), id = await dispatch("深色");
	assert.match(await tool("task_list", {}), /深色[\s\S]*步骤：/);
	assert.match(await tool("task_list", { task: id }), /目标：深色/);
});
