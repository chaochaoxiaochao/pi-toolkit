// A schedule's script is written by the model and runs without confirmation. It must not merge, by any route.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { notACheck } from "../service/guard.mjs";
import { listen, Peer } from "../service/rpc.mjs";
import { sandboxWorks } from "../service/sandbox.mjs";
import { world } from "./world.mjs";

const BIN = fileURLToPath(new URL("../bin/pi-bot", import.meta.url));

test("scripts that change something are refused when the schedule is created", async (t) => {
	const { service, tool } = await world(t);
	const create = (script) => tool("schedule_set", { title: "s", when: "每天 9:00", script, prompt: "p", project: "shop" });
	for (const script of ["pi-bot merge 1", `${BIN} merge 1`, "git pull", "git -C /x pull --ff-only", "git fetch", "git merge x", "git commit -am x", "git update-ref refs/heads/main x", "git push", "bash -c 'git pull'", "herdr agent prompt w1:p1 '/merge 1'", "nc -U ~/.pi/agent/pi-bot/bot.sock"]) await assert.rejects(create(script), /定时脚本/, script);
	for (const script of ["git status --short", "git ls-remote origin main", "git -C . log -1 --format=%h", "gh run list --limit 1", "npm outdated || true", "test -f x && exit 10"]) assert.equal(notACheck(script), undefined, script);
	await create("git log -1");
	service.canSandbox = false;
	await assert.rejects(create("git log -1"), /bubblewrap/);
});

test("the sandbox stops routes that a word list cannot see", async (t) => {
	assert.ok(await sandboxWorks(), "bubblewrap is required, also for this test");
	const { service, home, repo } = await world(t);
	service.canSandbox = true;
	const merges = [];
	const server = await listen(join(service.home, "bot.sock"), (socket) => new Peer(socket, (method) => { merges.push(method); return {}; }));
	t.after(() => server.close());
	const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
	git("branch", "ahead");
	git("switch", "-q", "ahead");
	execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "ahead"]);
	git("switch", "-q", "main");
	const before = git("rev-parse", "main");
	const out = join(home, "out.txt");
	let id = 0;
	// Stored directly, as if the early refusal had missed it.
	const runs = async (script) => {
		const schedule = service.db.insert("schedules", { title: `s${++id}`, when_text: "每天 9:00", script, prompt: "p", project: "shop", next_run_at: 0 });
		await service.runSchedule(schedule, Date.now());
		return JSON.parse(service.db.get("SELECT last FROM schedules WHERE id=?", schedule).last);
	};

	const socket = join(service.home, "bot.sock");
	const connect = `node -e 'require("net").connect(process.argv[1]).on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))' ${socket}`;
	execFileSync("bash", ["-c", connect]); // reachable outside, so the next line proves the sandbox
	assert.equal((await runs(connect)).failed, true);
	assert.equal((await runs(`p=/proc; for d in $p/[0-9]*; do test -S $d/root${socket} && exit 0; done; exit 1`)).failed, true, "not through another process");
	assert.equal((await runs(`ls ${service.home}/ledger.db`)).failed, true);
	assert.equal((await runs("g=git; $g merge ahead")).failed, true);
	assert.equal((await runs("cp .git/refs/heads/ahead .git/refs/heads/main")).failed, true);
	assert.equal((await runs(`umount ${repo} || mount -o remount,rw ${repo}`)).failed, true);
	assert.equal((await runs("systemctl --user status")).failed, true);
	assert.equal(git("rev-parse", "main"), before);
	assert.deepEqual(merges, []);

	const quiet = await runs("git status --porcelain");
	assert.equal(quiet.failed, false);
	assert.equal(quiet.wokeBot, false, "an ordinary check still works and stays quiet");
	assert.equal((await runs(`git log -1 --format=%s | tee ${out}`)).wokeBot, true);
	assert.equal(readFileSync(out, "utf8"), "init\n", "a check may keep notes outside the projects");
	assert.ok(existsSync(join(repo, ".git")));
	writeFileSync(join(repo, "still-writable"), "");
});
