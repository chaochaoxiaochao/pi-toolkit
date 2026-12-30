// Merging with real Git and a check that waits until the test lets it finish.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
		w.tool("task_dispatch", { project, title, goal: title });
		const id = service.db.get("SELECT MAX(id) AS id FROM tasks").id;
		const worktree = await service.worktree(service.task(id), service.project(project));
		commit(worktree, file, title);
		service.setTask(id, { status: "awaiting_merge", queued_at: null });
		return { id, worktree };
	};
	const started = async (n) => { for (let i = 0; i < 400 && !existsSync(join(home, `started.${n}`)); i++) await sleep(10); assert.ok(existsSync(join(home, `started.${n}`)), `check ${n} runs`); };
	const finish = (n, code = 0) => writeFileSync(join(home, `go.${n}`), String(code));
	const merge = (id) => { service.requestMerge(id); return service.merge(id); };
	const messages = (id) => service.db.get("SELECT COUNT(*) AS n FROM outbox WHERE kind='partner' AND task_id=?", id).n;
	return { ...w, git, commit, waiting, started, finish, merge, messages, main: () => git(repo, "rev-parse", "main") };
}

for (const [outcome, code] of [["passes", 0], ["fails", 1]]) test(`stopping during a slow check that ${outcome} neither merges nor revives the task`, async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("slow");
	const before = w.main(), sent = w.messages(id);
	const running = w.merge(id);
	await w.started("slow");
	w.tool("task_stop", { all: true });
	w.finish("slow", code);
	await running;
	assert.equal(w.status(id), "stopped");
	assert.equal(w.main(), before);
	assert.equal(w.messages(id), sent, "no partner gets new work");
	assert.equal(w.service.db.get("SELECT COUNT(*) AS n FROM agents WHERE role='partner' AND state='open'").n, 0);
});

test("stopping right after asking for a merge does not revive a task with a conflict", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("conflict", { file: "tracked.txt" });
	w.commit(w.repo, "tracked.txt", "mine\n");
	const running = w.merge(id); // stops before the first wait returns
	w.tool("task_stop", { task: id });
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

test("a fix that is not committed cannot make the check pass for the merge", async (t) => {
	const w = await ready(t);
	const { id, worktree } = await w.waiting("fix", { file: "code.txt" });
	w.service.db.run("UPDATE projects SET check_cmd='! grep -q rule rules.txt || grep -q fixed code.txt'");
	w.commit(w.repo, "rules.txt", "rule\n"); // main now asks for something the task does not do
	const before = w.main();
	writeFileSync(join(worktree, "code.txt"), "fixed\n");
	await w.merge(id);
	assert.equal(w.main(), before);
	assert.equal(w.status(id), "awaiting_merge");
	assert.match(w.service.task(id).notice, /任务目录里有没提交的改动[\s\S]*code\.txt/);
	w.git(worktree, "commit", "-qam", "fix");
	await w.merge(id);
	assert.equal(w.status(id), "merged");
	assert.match(w.git(w.repo, "show", "main:code.txt"), /fixed/, "what passed the check is what main has");
});

test("a new file the task forgot to add stops the merge, files left by the check do not", async (t) => {
	const w = await ready(t);
	const { id, worktree } = await w.waiting("files");
	w.service.db.run("UPDATE projects SET check_cmd='mkdir -p coverage && date > coverage/report'");
	await w.service.check(w.service.task(id), w.service.project("shop"), "check.log"); // the check after the report
	writeFileSync(join(worktree, "forgotten.txt"), "x");
	await w.merge(id);
	assert.match(w.service.task(id).notice, /forgotten\.txt/);
	assert.doesNotMatch(w.service.task(id).notice, /coverage/);
	w.git(worktree, "add", "forgotten.txt");
	w.git(worktree, "commit", "-qm", "add");
	await w.merge(id);
	assert.equal(w.status(id), "merged");
});

for (const [what, args] of [["another branch", ["switch", "-qc", "elsewhere"]], ["a detached commit", ["switch", "-q", "--detach", "HEAD~1"]]]) test(`a worktree on ${what} is refused at once and frees the queue`, async (t) => {
	const w = await ready(t);
	const wrong = await w.waiting("wrong"), next = await w.waiting("next");
	w.commit(w.repo, "ahead.txt", "main moved\n"); // merging main into the wrong branch would now be tempting
	w.git(wrong.worktree, ...args);
	const elsewhere = w.git(wrong.worktree, "rev-parse", "HEAD"), before = w.main();
	w.finish("wrong");
	w.finish("next");
	await w.merge(wrong.id);
	assert.equal(w.status(wrong.id), "awaiting_merge");
	assert.match(w.service.task(wrong.id).notice, /不在任务分支/);
	assert.equal(w.service.task(wrong.id).merge_requested, null, "the request ends");
	assert.ok(!existsSync(join(w.home, "started.wrong")), "nothing was checked");
	assert.equal(w.git(wrong.worktree, "rev-parse", "HEAD"), elsewhere, "the other branch is untouched");
	assert.equal(w.main(), before);
	await w.merge(next.id);
	assert.equal(w.status(next.id), "merged");
});

test("switching branches or committing in the worktree during the check stops the merge", async (t) => {
	const w = await ready(t);
	const change = { switched: (dir) => w.git(dir, "switch", "-qc", "elsewhere"), committed: (dir) => w.commit(dir, "late.txt", "x"), edited: (dir) => writeFileSync(join(dir, "tracked.txt"), "x") };
	for (const [name, act] of Object.entries(change)) {
		const { id, worktree } = await w.waiting(name);
		const before = w.main(), running = w.merge(id);
		await w.started(name);
		act(worktree);
		w.finish(name);
		await running;
		assert.equal(w.status(id), "awaiting_merge", name);
		assert.ok(w.service.task(id).notice, name);
		assert.equal(w.main(), before, name);
	}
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

test("a deleted worktree comes back for the merge", async (t) => {
	const w = await ready(t);
	const { id, worktree } = await w.waiting("gone");
	rmSync(worktree, { recursive: true, force: true });
	w.finish("gone");
	await w.merge(id);
	assert.equal(w.status(id), "merged");
});

test("a project cannot switch repositories under a running task, and its schedule ends with it", async (t) => {
	const w = await ready(t);
	const { id } = await w.waiting("busy");
	const other = join(w.home, "other");
	execFileSync("git", ["init", "-q", "-b", "main", other]);
	w.git(other, "commit", "-q", "--allow-empty", "-m", "init");
	await assert.rejects(w.service.addProject({ name: "shop", dir: other }), /没结束的任务/);
	w.tool("schedule_set", { title: "s", when: "每天 9:00", script: "true", prompt: "p", project: "shop" });
	w.tool("task_stop", { task: id });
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
