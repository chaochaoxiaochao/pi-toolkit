// Limits that must hold however a partner starts: the number of terminals, and what a read-only partner can change.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxedCommand } from "../service/sandbox.mjs";
import { world } from "./world.mjs";

test("a terminal stays when its task is over, opens again with its session, and only the last ones are kept", async (t) => {
	const { service, home, dispatch, put, status } = await world(t), file = join(home, "s.jsonl"), partner = (id) => service.partner(service.task(id)), ids = [];
	writeFileSync(file, "{}");
	for (let i = 1; i <= 7; i++) {
		const id = await dispatch(`t${i}`);
		ids.push(id);
		assert.equal(status(id), "running", "what is over takes no place from work");
		service.db.update("agents", partner(id).id, { pane_id: `p${id}`, started: 1, session_file: file });
		service.move(id, "report");
		service.move(id, "finish");
		service.finish(service.task(id), "做完了");
		service.db.update("tasks", id, { updated_at: i });
		assert.equal(partner(id).state, "open");
	}
	const open = () => ids.filter((id) => partner(id).state === "open");
	service.trimTabs();
	assert.deepEqual(open(), ids.slice(2));
	assert.equal(service.taskView(service.task(ids[0])).view.terminal, true);
	service.openTerminal(ids[0]);
	service.trimTabs();
	assert.deepEqual(open(), [ids[0], ...ids.slice(3)], "the one just opened counts as used");
	service.links.set(partner(ids[3]).id, { busy: true });
	service.openTerminal(ids[1]);
	service.trimTabs();
	assert.ok(open().includes(ids[3]), "nothing is closed while it is at something");

	const waits = await dispatch("waits");
	put(waits, "queued");
	assert.throws(() => service.openTerminal(waits), /还没开始/);
	service.db.update("agents", partner(ids[2]).id, { session_file: join(home, "gone.jsonl") });
	assert.throws(() => service.openTerminal(ids[2]), /没有这件事的会话记录/);
});

test("a stop closes the terminal; one the user closed stays closed, unless the task is at work", async (t) => {
	const { service, dispatch, put } = await world(t), a = await dispatch("A"), b = await dispatch("B"), c = await dispatch("C"), partner = (id) => service.partner(service.task(id)), opened = [];
	service.herdr = { snapshot: async () => ({ panes: [], agents: [] }), closePane: async () => {} };
	service.openAgent = async (agent) => { opened.push(agent.id); };
	for (const id of [a, b, c]) service.db.update("agents", partner(id).id, { pane_id: `p${id}`, started: 1 });
	service.stopTask(service.task(a));
	assert.equal(partner(a).state, "closed");
	put(b, "done");
	for (const id of [b, b, c]) await service.syncAgent(partner(id).id);
	assert.deepEqual([partner(b).state, partner(b).pane_id, partner(c).state, opened], ["closed", null, "open", [partner(c).id]]);
});

test("an agent that only reads cannot change a project or a directory it was given", async (t) => {
	const { service, tool, home, repo } = await world(t);
	service.canSandbox = true;
	const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
	git(repo, "config", "user.name", "t");
	git(repo, "config", "user.email", "t@example.invalid");
	const newest = () => service.task(service.db.get("SELECT MAX(id) AS id FROM tasks").id);
	const shell = (intro, command) => spawnSync("bash", ["-c", sandboxedCommand(intro.sandbox, command)], { encoding: "utf8" });

	await tool("task_dispatch", { project: "shop", title: "look", goal: "g", readonly: true });
	const reader = service.taskIntro(service.partner(newest()));
	await tool("task_dispatch", { project: "shop", title: "write", goal: "g" });
	assert.equal(service.taskIntro(service.partner(newest())).readonly, false, "others may write");
	const linked = join(home, "linked");
	git(repo, "worktree", "add", "-q", "--detach", linked);
	await tool("task_dispatch", { title: "look there", goal: "g", dir: linked, readonly: true });
	const elsewhere = service.taskIntro(service.partner(newest()));

	for (const [name, intro, dir] of [["reader", reader, repo], ["elsewhere", elsewhere, linked]]) {
		assert.equal(intro.readonly, true, name);
		const before = git(dir, "rev-parse", "HEAD");
		for (const command of ["echo x > new.txt", "git commit -q --allow-empty -m sneaky", "git update-ref refs/heads/main HEAD~0 && git tag t", `echo x > ${repo}/new.txt`, `node -e 'require("fs").writeFileSync("${dir}/new.txt","x")'`, `ls ${service.home}/ledger.db`]) assert.notEqual(shell(intro, command).status, 0, `${name}: ${command}`);
		const read = shell(intro, `pwd; git log -1 --format=%s; echo 'it'"'"'s fine' > ${home}/tmp-${name}`);
		assert.equal(read.status, 0, read.stderr);
		assert.equal(read.stdout, `${dir}\ninit\n`, `${name} can still read`);
		assert.ok(existsSync(join(home, `tmp-${name}`)));
		assert.equal(git(dir, "rev-parse", "HEAD"), before);
		assert.equal(git(dir, "status", "--porcelain"), "");
		assert.equal(git(repo, "tag"), "");
	}
	service.canSandbox = false;
	assert.equal(service.taskIntro(service.partner(newest())).sandbox, null, "without a sandbox there is no shell");
	writeFileSync(join(repo, "still-writable"), "");
});
