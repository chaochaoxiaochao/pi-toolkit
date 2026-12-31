// Limits that must hold however a partner starts: the number of terminals, and what a read-only partner can change.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxedCommand } from "../service/sandbox.mjs";
import { world } from "./world.mjs";

test("opening a terminal by hand stays within the limit", async (t) => {
	const { service, dispatch, status, put } = await world(t);
	const live = () => service.db.get("SELECT COUNT(*) AS n FROM agents WHERE state='open' OR pane_id IS NOT NULL").n;
	const partner = (id) => service.partner(service.task(id));
	const ids = [];
	for (let i = 1; i <= 5; i++) ids.push(await dispatch(`t${i}`));
	for (const id of ids.slice(0, 3)) service.db.update("agents", partner(id).id, { pane_id: `p${id}`, started: 1 });
	assert.deepEqual(ids.map(status), ["running", "running", "running", "queued", "queued"]);
	assert.throws(() => service.openTerminal(ids[3]), /还在排队/);
	service.db.update("agents", partner(ids[3]).id, { started: 1 }); // it worked before and waits for a slot again
	assert.throws(() => service.openTerminal(ids[3]), /已经有 3 件在做/);
	assert.equal(live(), 3);

	// One partner now waits for the user: it makes room, but only once its terminal is really gone.
	put(ids[0], "awaiting_merge");
	assert.equal(service.openTerminal(ids[3]), false);
	assert.equal(partner(ids[0]).state, "closed");
	assert.equal(live(), 3);
	service.db.update("agents", partner(ids[0]).id, { pane_id: null });
	assert.equal(service.openTerminal(ids[3]), true);
	assert.equal(live(), 3);
	assert.throws(() => service.openTerminal(ids[0]), /已经有 3 件在做/);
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
