import assert from "node:assert/strict";
import { test } from "node:test";
import { danger, leavesTaskBranch, simpleCommands } from "../service/guard.mjs";
import { nextRun, parseWhen } from "../service/when.mjs";
import { doing } from "../service/texts.mjs";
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
	const id = dispatch("push"), agent = service.partner(service.task(id));
	const call = { command: "git push", cwd: "/x", danger: "推送", key: "call-1" };
	void service.confirm(agent, call);
	void service.confirm(agent, call); // the partner reconnected
	const cards = service.pending(service.task(id), "confirm");
	assert.equal(cards.length, 1);
	assert.equal(status(id), "awaiting_user");
	service.answer({ id: cards[0].id, option: "deny" });
	assert.equal(status(id), "running");
	assert.match((await service.confirm(agent, call)).text, /没有执行/, "a repeat after the answer gets the result");
	void service.confirm(agent, { ...call, key: "call-2" });
	assert.equal(service.pending(service.task(id), "confirm").length, 1, "a new call asks again");
});

test("a report the bot ignores is asked about once, then goes to the user", async (t) => {
	const { service, dispatch, status } = await world(t);
	const id = dispatch("quiet"), agent = service.partner(service.task(id));
	service.accept(agent, "a1", "ask", { question: "which?", options: ["x", "y"], recommended: "y", reason: "r" });
	const report = service.waitingReport(service.task(id));
	service.chase(service.task(id), report);
	assert.equal(status(id), "running");
	assert.equal(service.db.get("SELECT COUNT(*) AS n FROM outbox WHERE dedupe LIKE 'nag-%'").n, 1);
	service.chase(service.task(id), report);
	assert.equal(status(id), "awaiting_user");
	const [card] = service.pending(service.task(id), "choice");
	assert.equal(card.question, "which?");
	assert.equal(card.recommended, "option-2");
});

test("a task conversation only touches its own task, and nobody but the user merges", async (t) => {
	const { service, tool, dispatch } = await world(t);
	const mine = dispatch("mine"), other = dispatch("other");
	const conversation = service.agent(service.newAgent({ role: "conversation", taskId: mine }));
	assert.throws(() => service.owned(conversation, other), /只管任务/);
	assert.throws(() => service.tool(conversation, { name: "task_dispatch", args: {}, key: "x" }), /不能用/);
	assert.throws(() => tool("task_merge", { task: mine }), /不能用/);
	assert.throws(() => service.requestMerge(mine), /不能合入/);
});

test("the phone sees what a working partner does, not what it did", async (t) => {
	const { service, dispatch } = await world(t), id = dispatch("fix");
	const task = service.task(id), partner = service.partner(task);
	service.db.update("agents", partner.id, { state: "open" });
	service.links.set(partner.id, { peer: { notify() {} }, busy: true });
	const says = (tool, input) => service.fromAgent(service.partner(task), "doing", { text: doing(tool, input) });
	const seen = () => service.taskView(service.task(id)).doing;
	const before = service.chatRevision;
	assert.equal(seen(), "正在想");
	await says("bash", { command: "cd /w && API_TOKEN=secret-123 npm test" });
	assert.equal(seen(), "正在跑测试或检查", "a command never leaves the computer: it can hold a password");
	for (const command of ["curl -H 'Authorization: secret-123' x", "git commit -m secret-123", "make secret-123"]) assert.doesNotMatch(doing("bash", { command }), /secret/);
	await says("edit", { path: "/w/src/coupon.mjs" });
	assert.equal(seen(), "正在改 coupon.mjs");
	assert.equal(service.chatRevision, before, "phones are not woken for every call");
	await service.fromAgent(service.partner(task), "doing", { text: "" });
	assert.equal(seen(), "正在想", "a call that ended is not shown any more");
	service.links.get(partner.id).busy = false;
	assert.equal(seen(), null);
	clearTimeout(service.doingTimer);
});

test("a tap on an old card does not decide about a newer report; old open tasks stay on the phone", async (t) => {
	const { service, dispatch, status } = await world(t), id = dispatch("first");
	const report = () => service.db.insert("reports", { task_id: id, agent_id: service.partner(service.task(id)).id, phase: 0, attempt_id: String(Math.random()), kind: "report", payload: { summary: "x" }, state: "handled", created_at: 1 });
	const old = report();
	report();
	service.setTask(id, { status: "awaiting_merge", queued_at: null });
	assert.throws(() => service.sameReport(id, old), /新的汇报/);
	assert.equal(status(id), "awaiting_merge");
	for (let i = 0; i < 101; i++) service.setTask(dispatch(`later ${i}`), { status: "stopped", queued_at: null });
	assert.ok((await service.phone("bot.overview", {})).tasks.some((task) => task.id === id));
});

test("a partner that waits for its reviewer is not taken for one that stopped", async (t) => {
	const { service, dispatch, status } = await world(t), id = dispatch("fix");
	const partner = service.partner(service.task(id));
	service.db.update("agents", partner.id, { state: "open" });
	service.links.set(partner.id, { peer: { notify() {} }, busy: true });
	service.herdr.snapshot = async () => ({ agents: [] });
	const idle = (waiting) => service.fromAgent(partner, "activity", { busy: false, waiting });
	const later = async (minutes) => { const now = Date.now; Date.now = () => now() + minutes * 60_000; try { await service.watchPartners(); } finally { Date.now = now; } };
	await idle(true);
	assert.equal(service.taskView(service.task(id)).doing, "在等审查或后台命令");
	await later(10);
	assert.equal(status(id), "running");
	await later(31); // it never came back
	assert.equal(status(id), "unconfirmed");
	service.setTask(id, { status: "running" });
	await idle(false);
	await later(10);
	assert.equal(status(id), "unconfirmed");
	clearTimeout(service.doingTimer);
});
