// Merging with real Git and a check that waits until the test lets it finish.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "./world.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ready(t) {
	const w = await world(t);
	const { service, home, repo } = w;
	const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
	git(repo, "config", "user.name", "t");
	git(repo, "config", "user.email", "t@example.invalid");
	const commit = (dir, file, body) => { writeFileSync(join(dir, file), body); git(dir, "add", file); git(dir, "commit", "-qm", file); };
	commit(repo, "tracked.txt", "base\n");
	// started.N marks a running check; the content of go.N is its exit code.
	const check = (n) => `touch ${home}/started.${n}; while [ ! -e ${home}/go.${n} ]; do sleep 0.02; done; exit $(cat ${home}/go.${n})`;
	const waiting = async (title, { project = "shop", file = `${title}.txt`, n = title } = {}) => {
		service.db.run("UPDATE projects SET check_cmd=? WHERE name=?", check(n), project);
		await w.tool("task_dispatch", { project, title, goal: title });
		const id = service.db.get("SELECT MAX(id) AS id FROM tasks").id;
		const worktree = await service.worktree(service.task(id), service.project(project));
		commit(worktree, file, title);
		w.put(id, "awaiting_merge");
		return { id, worktree };
	};
	const started = async (n) => { for (let i = 0; i < 400 && !existsSync(join(home, `started.${n}`)); i++) await sleep(10); assert.ok(existsSync(join(home, `started.${n}`)), `check ${n} runs`); };
	const finish = (n, code = 0) => writeFileSync(join(home, `go.${n}`), String(code));
	const merge = (id) => { service.requestMerge(id); return service.merge(id); };
	const messages = (id) => service.db.get("SELECT COUNT(*) AS n FROM outbox WHERE kind='partner' AND task_id=?", id).n;
	const last = (id) => service.db.get("SELECT text FROM outbox WHERE task_id=? AND kind='partner' ORDER BY id DESC", id).text;
	return { ...w, last, git, commit, waiting, started, finish, merge, messages, main: () => git(repo, "rev-parse", "main") };
}

for (const [outcome, code] of [["passes", 0], ["fails", 1]]) test(`stopping during a slow check that ${outcome} neither merges nor revives the task`, async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("slow");
	const before = w.main(), sent = w.messages(id);
	const running = w.merge(id);
	await w.started("slow");
	await w.tool("task_stop", { all: true });
	w.finish("slow", code);
	await running;
	assert.equal(w.status(id), "stopped");
	assert.equal(w.main(), before);
	assert.equal(w.messages(id), sent, "no partner gets new work");
	assert.equal(w.service.db.get("SELECT COUNT(*) AS n FROM agents WHERE state='open'").n, 0);
});

test("stopping right after asking for a merge does not revive a task with a conflict", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("conflict", { file: "tracked.txt" });
	w.commit(w.repo, "tracked.txt", "mine\n");
	const running = w.merge(id); // stops before the first wait returns
	await w.tool("task_stop", { task: id });
	await running;
	assert.equal(w.status(id), "stopped");
	assert.equal(w.service.task(id).notice, null);
});

test("a failed check or a conflict still goes back when the user did not stop it", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("bad");
	const running = w.merge(id);
	w.finish("bad", 1);
	await running;
	assert.notEqual(w.status(id), "awaiting_merge");
	assert.match(w.service.db.get("SELECT text FROM outbox WHERE task_id=? ORDER BY id DESC", id).text, /退回：检查没过/);
});

for (const [what, file] of [["an unrelated tracked file", "tracked.txt"], ["a new untracked file", "notes.txt"]]) test(`${what} changed during the check stops the merge`, async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("edit");
	const before = w.main(), running = w.merge(id);
	await w.started("edit");
	writeFileSync(join(w.repo, file), "my work\n");
	w.finish("edit");
	await running;
	assert.equal(w.status(id), "awaiting_merge");
	assert.match(w.service.task(id).notice, /没提交的改动/);
	assert.match(w.service.task(id).notice, new RegExp(file));
	assert.equal(w.main(), before);
	w.git(w.repo, "stash", "-qu");
	await w.merge(id);
	assert.equal(w.status(id), "merged", "after cleaning up it merges");
});

test("only committed content is checked: an uncommitted fix does not help, and later does", async (t) => {
	const w = await ready(t);
	const { id, worktree } = await w.waiting("fix", { file: "code.txt" });
	w.service.db.run("UPDATE projects SET check_cmd='! grep -q rule rules.txt || grep -q fixed code.txt'");
	w.commit(w.repo, "rules.txt", "rule\n"); // main now asks for something the task does not do
	const before = w.main();
	writeFileSync(join(worktree, "code.txt"), "fixed\n");
	await w.merge(id);
	assert.equal(w.main(), before);
	assert.match(w.last(id), /退回：检查没过[\s\S]*漏提交/);
	w.git(worktree, "commit", "-qam", "fix");
	w.put(id, "awaiting_merge");
	await w.merge(id);
	assert.equal(w.status(id), "merged");
	assert.match(w.git(w.repo, "show", "main:code.txt"), /fixed/, "what passed the check is what main has");
});

for (const [when, during] of [["before", false], ["during", true]]) test(`a missing module added next to the check's own output ${when} the check does not reach main unnoticed`, async (t) => {
	const w = await ready(t);
	const { id, worktree } = await w.waiting("module");
	w.finish("module");
	const wait = during ? `touch ${w.home}/started.${when}; while [ ! -e ${w.home}/go.${when} ]; do sleep 0.02; done;` : "";
	const check = `mkdir -p coverage; date > coverage/report; ${wait} test -e coverage/module.js`;
	w.service.db.run("UPDATE projects SET check_cmd=?", check);
	mkdirSync(join(worktree, "coverage"));
	writeFileSync(join(worktree, "coverage", "report"), "from the check after the report");
	const add = () => writeFileSync(join(worktree, "coverage", "module.js"), "x");
	const before = w.main();
	if (!during) add();
	const running = w.merge(id);
	if (during) { await w.started(when); add(); w.finish(when); }
	await running;
	assert.equal(w.main(), before);
	assert.match(w.last(id), /退回：检查没过/);
	w.git(worktree, "add", "coverage/module.js");
	w.git(worktree, "commit", "-qm", "add");
	w.put(id, "awaiting_merge");
	await w.merge(id);
	assert.equal(w.status(id), "merged");
	assert.equal(w.git(w.repo, "ls-files", "coverage"), "coverage/module.js", "the check's own output stays out of main");
});

test("the task's directory does not matter: another branch, a detached commit, edits, or no directory", async (t) => {
	const w = await ready(t);
	const states = {
		switched: (dir) => w.git(dir, "switch", "-qc", "elsewhere"),
		detached: (dir) => w.git(dir, "switch", "-q", "--detach", "HEAD~1"),
		edited: (dir) => writeFileSync(join(dir, "tracked.txt"), "not committed\n"),
		gone: (dir) => rmSync(dir, { recursive: true, force: true }),
	};
	for (const [name, change] of Object.entries(states)) {
		const { id, worktree } = await w.waiting(name);
		w.commit(w.repo, `${name}-main.txt`, "main moved\n");
		change(worktree);
		const at = existsSync(worktree) && w.git(worktree, "rev-parse", "HEAD");
		w.finish(name);
		await w.merge(id);
		assert.equal(w.status(id), "merged", `${name}: ${w.service.task(id).notice}`);
		assert.equal(w.git(w.repo, "show", `main:${name}.txt`), name);
		assert.equal(w.git(w.repo, "show", "main:tracked.txt"), "base");
		if (at) assert.equal(w.git(worktree, "rev-parse", "HEAD"), at, "the merge does not touch the directory");
		if (name === "edited") assert.match(w.service.task(id).notice, /没有合入，保留在[\s\S]*tracked\.txt/, "work that was not merged is named");
		else assert.equal(w.service.task(id).notice, null);
	}
	assert.deepEqual(readdirSync(join(w.service.home, "merging")), [], "throwaway directories are removed");
	assert.doesNotMatch(w.git(w.repo, "worktree", "list"), /merging/);
});

test("words that come while Git moves main start the next version instead of getting lost", async (t) => {
	const w = await ready(t), { id } = await w.waiting("late-wish"), remote = w.service.remoteOf.bind(w.service);
	w.finish("late-wish");
	w.service.remoteOf = async (project) => { await w.service.phone("task.message", { id, text: "再加一行" }); return remote(project); };
	await w.merge(id);
	assert.equal(w.status(id), "merged");
	const [next] = w.service.db.all("SELECT * FROM tasks WHERE parent_id=?", id);
	assert.equal(next.goal, "再加一行");
	assert.equal(w.service.unread(w.service.task(id)), false);
});

test("after a merge the next round begins at the latest main in the same directory; after a stop it goes on where it was", async (t) => {
	const w = await ready(t), { service } = w, first = await w.waiting("one"), project = service.project("shop"), again = async (id, text) => service.task((await service.phone("task.message", { id, text })).task);
	w.finish("one");
	await w.merge(first.id);
	w.commit(w.repo, "other.txt", "from another task");
	const second = await again(first.id, "再加");
	assert.equal(await service.worktree(second, project), first.worktree);
	assert.equal(w.git(first.worktree, "rev-parse", "HEAD"), w.main());
	assert.equal(service.task(second.id).base_commit, w.main());
	w.commit(first.worktree, "two.txt", "2");
	writeFileSync(join(first.worktree, "tracked.txt"), "half\n");
	service.stopTask(service.task(second.id));
	const third = await again(second.id, "接着");
	await service.worktree(third, project);
	assert.deepEqual([service.task(third.id).branch, service.task(third.id).base_commit], [service.task(second.id).branch, service.task(second.id).base_commit]);
	assert.equal(readFileSync(join(first.worktree, "tracked.txt"), "utf8"), "half\n", "what was not committed is still there");

	// Closed long ago: the directory is gone, and comes back in the same place, where Pi looks for the session.
	w.git(first.worktree, "commit", "-qam", "three");
	w.put(third.id, "awaiting_merge");
	await w.merge(third.id);
	assert.equal(w.status(third.id), "merged", service.task(third.id).notice);
	const agent = service.partner(service.task(third.id)).id;
	service.db.update("agents", agent, { state: "closed" });
	await service.syncAgent(agent);
	assert.ok(!existsSync(first.worktree));
	const fourth = await again(third.id, "再来");
	assert.equal(await service.worktree(fourth, project), first.worktree);
	assert.equal(w.git(first.worktree, "rev-parse", "HEAD"), w.main());
});

test("changes in the way of the latest main are kept", async (t) => {
	const w = await ready(t), { service } = w, { id, worktree } = await w.waiting("dirty");
	w.finish("dirty");
	writeFileSync(join(worktree, "tracked.txt"), "mine\n");
	await w.merge(id);
	w.commit(w.repo, "tracked.txt", "theirs\n");
	const { task } = await service.phone("task.message", { id, text: "再改" });
	await service.worktree(service.task(task), service.project("shop"));
	assert.equal(readFileSync(join(worktree, "tracked.txt"), "utf8"), "mine\n");
	assert.equal(w.git(worktree, "branch", "--show-current"), service.task(task).branch);
	assert.equal(service.task(task).base_commit, w.git(worktree, "rev-parse", "HEAD"));
});

test("a lost task branch is never replaced by an empty one, and frees the queue", async (t) => {
	const w = await ready(t);
	const lost = await w.waiting("lost"), next = await w.waiting("next");
	const { branch } = w.service.task(lost.id), before = w.main();
	rmSync(lost.worktree, { recursive: true, force: true });
	w.git(w.repo, "worktree", "prune");
	w.git(w.repo, "branch", "-D", branch);
	w.finish("lost");
	w.finish("next");
	await w.merge(lost.id);
	assert.equal(w.status(lost.id), "awaiting_merge");
	assert.match(w.service.task(lost.id).notice, /已经不在了/);
	assert.equal(w.service.task(lost.id).merge_requested, null);
	assert.equal(w.main(), before);
	await assert.rejects(w.service.worktree(w.service.task(lost.id), w.service.project("shop")), /已经不在了/, "nor for a partner that starts again");
	assert.equal(w.git(w.repo, "branch", "--list", branch), "");
	await w.merge(next.id);
	assert.equal(w.status(next.id), "merged");
});

test("a branch without anything new is not reported as merged; a merge the service did not live to record is", async (t) => {
	const w = await ready(t);
	const empty = await w.waiting("empty"), done = await w.waiting("done");
	w.commit(w.repo, "later.txt", "x");
	w.git(empty.worktree, "reset", "-q", "--hard", "main");
	await w.merge(empty.id);
	assert.equal(w.status(empty.id), "awaiting_merge");
	assert.match(w.service.task(empty.id).notice, /没有可以合入的内容/);

	w.finish("done");
	const record = w.service.merged;
	w.service.merged = async () => {}; // killed right after main moved
	await w.merge(done.id);
	w.service.merged = record;
	assert.equal(w.status(done.id), "awaiting_merge");
	const after = w.main();
	await w.service.merge(done.id); // the restarted service finds the request again
	assert.equal(w.status(done.id), "merged");
	assert.equal(w.main(), after, "and does not merge twice");
});

test("a commit on the task branch during the check stops the merge", async (t) => {
	const w = await ready(t);
	const { id, worktree } = await w.waiting("late");
	const before = w.main(), running = w.merge(id);
	await w.started("late");
	w.commit(worktree, "more.txt", "x");
	w.finish("late");
	await running;
	assert.equal(w.status(id), "awaiting_merge");
	assert.match(w.service.task(id).notice, /任务分支 .* 变了/);
	assert.equal(w.main(), before);
	await w.merge(id);
	assert.equal(w.status(id), "merged");
	assert.equal(w.git(w.repo, "show", "main:more.txt"), "x");
});

test("the setup command prepares the clean directory; when it fails the user hears about it", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("deps");
	await w.service.addProject({ name: "shop", dir: w.repo, check: "test -e node_modules/ok", setup: "echo no network; exit 3" });
	const sent = w.messages(id);
	await w.merge(id);
	assert.equal(w.status(id), "awaiting_merge");
	assert.match(w.service.task(id).notice, /准备命令没成功[\s\S]*退出码 3[\s\S]*no network/);
	assert.equal(w.messages(id), sent, "the partner cannot repair that");
	await w.service.addProject({ name: "shop", dir: w.repo, check: "test -e node_modules/ok", setup: "mkdir node_modules && touch node_modules/ok" });
	await w.merge(id);
	assert.equal(w.status(id), "merged");
	assert.ok(!existsSync(join(w.repo, "node_modules")));
});

test("main that keeps moving ends the merge after a few tries", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("race");
	const outside = join(w.home, "outside");
	w.git(w.repo, "switch", "-qc", "parking"); // main is not checked out, as when another tool moves it
	w.git(w.repo, "worktree", "add", "-q", "--detach", outside, "main");
	w.service.db.run("UPDATE projects SET check_cmd=?", `echo run >> ${w.home}/runs; cd ${outside} && git commit -q --allow-empty -m move && git update-ref refs/heads/main HEAD`);
	await w.merge(id);
	assert.equal(w.status(id), "awaiting_merge");
	assert.match(w.service.task(id).notice, /一直有新的提交/);
	assert.equal(readFileSync(join(w.home, "runs"), "utf8").trim().split("\n").length, 5);
});

test("main is left alone while the user rebases it", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("rebase");
	w.git(w.repo, "branch", "upstream");
	w.commit(w.repo, "tracked.txt", "mine\n");
	w.git(w.repo, "switch", "-q", "upstream");
	w.commit(w.repo, "tracked.txt", "theirs\n");
	w.git(w.repo, "switch", "-q", "main");
	assert.throws(() => execFileSync("git", ["-C", w.repo, "rebase", "upstream"], { stdio: "ignore" }));
	const before = w.main();
	await w.merge(id);
	assert.match(w.service.task(id).notice, /rebase/);
	assert.equal(w.main(), before);
	w.git(w.repo, "rebase", "--abort");
});

test("a project cannot switch repositories under a running task, and its schedule ends with it", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("busy");
	const other = join(w.home, "other");
	execFileSync("git", ["init", "-q", "-b", "main", other]);
	w.git(other, "commit", "-q", "--allow-empty", "-m", "init");
	await assert.rejects(w.service.addProject({ name: "shop", dir: other }), /没结束的任务/);
	await w.tool("schedule_set", { title: "s", when: "每天 9:00", script: "true", prompt: "p", project: "shop" });
	await w.tool("task_stop", { task: id });
	w.service.db.run("DELETE FROM projects");
	const schedule = w.service.db.get("SELECT * FROM schedules");
	await w.service.runSchedule(schedule.id, schedule.next_run_at);
	const after = w.service.db.get("SELECT * FROM schedules");
	assert.equal(after.enabled, 0);
	assert.match(after.last, /已经移除/);
});

test("one repository merges one task at a time, also under two names and from a linked worktree", async (t) => {
	const w = await ready(t);
	const linked = join(w.home, "linked");
	w.git(w.repo, "worktree", "add", "-q", "-b", "side", linked);
	await w.service.addProject({ name: "alias", dir: linked });
	assert.equal(w.service.project("alias").store, w.service.project("shop").store);
	const first = await w.waiting("one"), second = await w.waiting("two", { project: "alias" });
	w.service.requestMerge(first.id);
	await sleep(3);
	w.service.requestMerge(second.id);
	delete w.service.pump; // the real queue
	w.service.syncAgent = () => sleep(1000); // no terminals here
	w.service.pump();
	await w.started("one");
	await sleep(300);
	assert.ok(!existsSync(join(w.home, "started.two")), "the second waits for the first");
	w.finish("one");
	w.finish("two");
	for (let i = 0; i < 500 && w.status(second.id) !== "merged"; i++) await sleep(10);
	assert.deepEqual([w.status(first.id), w.status(second.id)], ["merged", "merged"]);
	assert.ok(existsSync(join(w.repo, "one.txt")) && existsSync(join(w.repo, "two.txt")));
});
