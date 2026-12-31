// The user's list of projects, the check a partner brings, and repositories inside a project.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readConfig } from "../service/cli.mjs";
import { world } from "./world.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const own = (dir) => { git(dir, "config", "user.name", "t"); git(dir, "config", "user.email", "t@example.invalid"); };
const commit = (dir, file, body) => { writeFileSync(join(dir, file), body); git(dir, "add", file); git(dir, "commit", "-qm", file); };

async function ready(t) {
	const w = await world(t), { service, repo } = w;
	own(repo);
	const start = async (title) => {
		const id = w.dispatch(title), worktree = await service.worktree(service.task(id), service.project("shop"));
		return { id, worktree, brief: service.db.get("SELECT text FROM outbox WHERE task_id=? AND kind='partner'", id).text };
	};
	const report = async (id, extra = {}) => {
		const agent = service.partner(service.task(id)), review = join(service.task(id).worktree, ".pi/herdr-subagents/runs/r/tasks/t");
		mkdirSync(review, { recursive: true });
		writeFileSync(join(review, "task.json"), JSON.stringify({ agent: "reviewer", status: "completed", completedAt: new Date(Date.now() + 5000) }));
		service.accept(agent, String(Math.random()), "report", { status: "done", summary: "ok", verification: "", decisions: [], ...extra });
		const row = service.db.get("SELECT MAX(id) AS id FROM reports WHERE task_id=?", id).id;
		await service.verify(row);
		return service.report(service.db.get("SELECT * FROM reports WHERE id=?", row));
	};
	const accept = (id) => service.pass(service.task(id), service.lastReport(service.task(id)));
	const merge = async (id) => { accept(id); service.requestMerge(id); await service.merge(id); };
	const said = (id) => service.db.get("SELECT text FROM outbox WHERE task_id=? AND kind='partner' ORDER BY id DESC", id).text;
	return { ...w, start, report, accept, merge, said };
}

test("the bot adds a directory or starts a project only when the user said so", async (t) => {
	const { service, home } = await world(t), main = service.mainAgent(), link = service.links.get(main.id);
	const place = mkdtempSync(join(homedir(), "pi-bot-test-"));
	t.after(() => rmSync(place, { recursive: true, force: true }));
	own(service.project("shop").dir);
	process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "t"; process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "t@example.invalid";
	const add = (args, key = String(Math.random())) => service.tool(main, { name: "project_add", args, key });
	link.wake = { task_id: 1 };
	await assert.rejects(add({ dir: join(place, "a"), create: true }), /用户说了/);
	link.wake = { task_id: null }; // a schedule
	await assert.rejects(add({ dir: join(place, "a"), create: true }), /用户说了/);
	link.wake = undefined;
	await assert.rejects(add({ dir: join(place, "typo") }), /没有目录/);
	await assert.rejects(add({ name: "../evil", create: true }), /项目名/);
	await assert.rejects(add({ dir: join(home, "outside"), create: true }), /新项目要放在/);
	mkdirSync(join(place, "full")); writeFileSync(join(place, "full", "x"), "");
	await assert.rejects(add({ dir: join(place, "full"), create: true }), /已经有内容/);
	const first = await add({ dir: join(place, "notes"), create: true, aliases: ["笔记"] }, "same");
	assert.deepEqual(await add({ dir: join(place, "notes"), create: true }, "same"), first, "a repeated call changes nothing");
	assert.equal(git(join(place, "notes"), "rev-list", "--count", "main"), "1");
	assert.deepEqual(JSON.parse(service.project("notes").aliases), ["笔记"]);
	assert.match(service.tool(main, { name: "project_list", args: {}, key: "l" }).text, /笔记/);
	assert.throws(() => service.runTool({ role: "conversation" }, { name: "project_add", args: {}, key: "c" }), /不能用/);
});

test("the config file holds the list of projects", (t) => {
	const dir = mkdtempSync("/tmp/pi-bot-config-"); t.after(() => rmSync(dir, { recursive: true }));
	const file = join(dir, "c.json");
	writeFileSync(file, JSON.stringify({ projects: ["~/a", { dir: "/b", name: "bee" }] }));
	assert.equal(readConfig(file).projects.length, 2);
	writeFileSync(file, JSON.stringify({ projects: "~/a" }));
	assert.throws(() => readConfig(file), /projects/);
});

test("a missing check is asked for once, tried in a clean directory, and kept after the merge", async (t) => {
	const w = await ready(t), { service } = w;
	const a = await w.start("first");
	assert.match(a.brief, /scripts\/check\.sh/);
	assert.match(a.brief, /verify\/SKILL\.md/);
	const b = await w.start("second");
	assert.doesNotMatch(b.brief, /Verify skill/, "one task at a time");
	commit(a.worktree, "code.txt", "x");
	const offer = (command) => w.report(a.id, { check: { command, why: "Makefile" } });
	await offer("true; echo ok");
	assert.match(w.said(a.id), /什么也没检查/);
	service.setTask(a.id, { status: "running" });
	writeFileSync(join(a.worktree, "local.txt"), "only here");
	await offer("test -e local.txt");
	assert.match(w.said(a.id), /干净目录/);
	service.setTask(a.id, { status: "running" });
	commit(a.worktree, "check.sh", "test -e code.txt\n");
	const good = await offer("bash check.sh");
	assert.deepEqual(good.evidence.check, { ok: true, command: "bash check.sh", added: true });
	assert.equal(service.project("shop").check_cmd, null, "not before the user merged it");
	await w.merge(a.id);
	assert.equal(w.status(a.id), "merged");
	assert.equal(service.project("shop").check_cmd, "bash check.sh");

	commit(b.worktree, "other.txt", "y"); // began before the check existed
	assert.deepEqual((await w.report(b.id)).evidence.check, { later: true, command: "bash check.sh" });
	await w.merge(b.id);
	assert.equal(w.status(b.id), "merged");
	const c = await w.start("third");
	assert.doesNotMatch(c.brief, /Verify skill/, "not brought up again");
	commit(c.worktree, "third.txt", "z");
	assert.equal((await w.report(c.id)).evidence.check.ok, true);
});

test("a check the user set is not replaced", async (t) => {
	const w = await ready(t);
	await w.service.addProject({ name: "shop", dir: w.repo, check: "test -e a.txt" });
	const { id, worktree } = await w.start("change");
	commit(worktree, "a.txt", "x");
	await w.report(id, { check: { command: "bash other.sh", why: "easier" } });
	assert.match(w.said(id), /用户定的/);
	assert.equal(w.service.project("shop").check_cmd, "test -e a.txt");
});

test("work in an ignored repository inside the project counts and is never deleted", async (t) => {
	const w = await ready(t), { service } = w;
	commit(w.repo, ".gitignore", "device/*/\n.pi/\n");
	const { id, worktree } = await w.start("firmware");
	const inner = join(worktree, "device/BG1/1.0/app");
	mkdirSync(inner, { recursive: true });
	git(inner, "init", "-q", "-b", "fix/usb");
	own(inner);
	commit(inner, "can.c", "one\n");
	writeFileSync(join(inner, "can.c"), "two\n");
	await w.report(id);
	assert.match(w.said(id), /没提交的改动：device\/BG1/);
	service.setTask(id, { status: "running" });
	git(inner, "commit", "-qam", "two");
	const { evidence } = await w.report(id);
	assert.equal(evidence.repos[0].branch, "fix/usb");
	assert.equal(evidence.repos[0].pushed, false);
	w.accept(id);
	assert.equal(w.status(id), "done", "there is nothing to merge in the project itself");
	assert.match(service.task(id).notice, /fix\/usb，还没推送/);

	// With a change in the project too, the merge must not take the inner repository with it.
	const both = await w.start("both");
	commit(both.worktree, "manifest.xml", "x");
	const second = join(both.worktree, "device/BG1/1.0/app");
	mkdirSync(second, { recursive: true });
	git(second, "init", "-q");
	own(second);
	commit(second, "a.c", "only copy");
	await w.report(both.id);
	const { diff } = await service.phone("task.diff", { id: both.id });
	assert.match(diff, /manifest\.xml/);
	await w.merge(both.id);
	assert.equal(w.status(both.id), "merged", service.task(both.id).notice);
	await service.syncAgent(service.db.get("SELECT id FROM agents WHERE task_id=?", both.id).id);
	assert.ok(existsSync(join(second, "a.c")), "unpushed work survives");
	assert.match(service.task(both.id).notice, /还没推送/);
});

test("the user's own linked worktrees do not block a merge, other new files do", async (t) => {
	const w = await ready(t);
	git(w.repo, "worktree", "add", "-q", "-b", "mine", join(w.repo, ".worktrees/mine"));
	const { id, worktree } = await w.start("change");
	commit(worktree, "a.txt", "x");
	await w.report(id);
	await w.merge(id);
	assert.equal(w.status(id), "merged", w.service.task(id).notice);
	const next = await w.start("next");
	commit(next.worktree, "b.txt", "x");
	await w.report(next.id);
	writeFileSync(join(w.repo, ".worktrees/loose.txt"), "");
	await w.merge(next.id);
	assert.match(w.service.task(next.id).notice, /没提交/);
});
