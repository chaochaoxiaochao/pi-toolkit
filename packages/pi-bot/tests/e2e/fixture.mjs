// The real service, Herdr and Pi in a home of their own. Agents use a scripted model without a network. The bot's model is
// scripted too, or the real one. Nothing here touches the user's bot, Herdr sessions or logins.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { request } from "../../service/cli.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(what, check, ms = 45_000) {
	const end = Date.now() + ms;
	for (let last; Date.now() < end;) {
		try { const value = await check(); if (value) return value; } catch (error) { last = error; if (error.code === "ERR_ASSERTION") throw error; }
		await sleep(80);
		if (Date.now() >= end && last) throw new Error(`timed out: ${what}: ${last.message}`);
	}
	throw new Error(`timed out: ${what}`);
}

/** Writes the cases to RESULT. A case counts only when its work came to the end. */
export function results() {
	const cases = {}, extra = {};
	const save = () => { if (process.env.RESULT) writeFileSync(process.env.RESULT, JSON.stringify({ cases, ...extra })); };
	save();
	return { extra, save, async show(name, work) { await work(); cases[name] = true; save(); console.log(`PASS ${name}`); } };
}

export async function world({ projects = ["shop", "admin", "docs"], bot = { model: "offline/bot", thinking: "off" }, env = {}, prepare = () => {} } = {}) {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-e2e-")), agent = join(home, ".pi", "agent"), data = join(agent, "pi-bot"), session = `e2e-${process.pid}-${Date.now().toString(36)}`;
	const socket = join(data, "bot.sock"), path = `${join(home, "bin")}:${process.env.PATH}`;
	mkdirSync(agent, { recursive: true });
	// No test reaches GitHub: this gh only writes down that it was called.
	mkdirSync(join(home, "bin"));
	writeFileSync(join(home, "bin", "gh"), `#!/bin/sh\necho "$@" >> "${home}/gh-calls"\n`, { mode: 0o755 });
	prepare(agent);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = t\n\temail = t@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const settings = existsSync(join(agent, "settings.json")) ? JSON.parse(readFileSync(join(agent, "settings.json"), "utf8")) : {};
	writeFileSync(join(agent, "settings.json"), JSON.stringify({ ...settings, defaultProvider: "offline", defaultModel: "agent", extensions: [...settings.extensions ?? [], join(root, "tests", "e2e", "provider.ts")] }));
	writeFileSync(join(agent, "pi-bot.json"), JSON.stringify({ bot, maxPartners: 3 }));
	const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(HERDR|PI_|XDG_)/.test(key)));
	const vars = { ...clean, HOME: home, PATH: path, PI_OFFLINE: "1", E2E_HOME: home, ...env };
	const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { env: vars, encoding: "utf8" }).trim();
	const repos = {}, remotes = {};
	for (const name of projects) {
		const dir = repos[name] = join(home, name);
		execFileSync("git", ["init", "-q", dir], { env: vars });
		writeFileSync(join(dir, "base.txt"), "base\n");
		git(dir, "add", "."); git(dir, "commit", "-qm", "base");
		execFileSync("git", ["clone", "-q", "--bare", dir, remotes[name] = join(home, `${name}.git`)], { env: vars });
		git(dir, "remote", "add", "origin", remotes[name]); git(dir, "fetch", "-q");
	}
	let child, log = "";
	const call = (method, params = {}) => request(socket, method, params);
	const start = async () => {
		child = spawn(process.execPath, [join(root, "bin", "pi-bot"), "serve", "--home", data, "--config", join(agent, "pi-bot.json"), "--herdr-session", session], { env: vars, cwd: home, stdio: ["ignore", "pipe", "pipe"] });
		for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (text) => { log += text; if (process.env.E2E_LOG) process.stderr.write(text); });
		await until("the service answers", () => { assert.equal(child.exitCode, null, `the service ended:\n${log.slice(-3000)}`); return call("bot.main").then((main) => main.ready, () => false); });
	};
	const w = {
		home, data, session, socket, repos, remotes, git, call, start, vars, log: () => log,
		/** Killed without a chance to write anything. */
		async kill() { const gone = new Promise((resolve) => child.once("exit", resolve)); child.kill("SIGKILL"); await gone; },
		async close() {
			child?.kill("SIGKILL");
			try { execFileSync("herdr", ["--session", session, "server", "stop"], { env: vars, stdio: "ignore", timeout: 10_000 }); } catch {}
			await sleep(300);
			for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid)) {
				try { const own = readFileSync(`/proc/${pid}/environ`, "utf8").includes(`E2E_HOME=${home}\0`) || readlinkSync(`/proc/${pid}/cwd`).startsWith(home); if (own) process.kill(Number(pid), "SIGKILL"); } catch {}
			}
			await sleep(200);
			rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
		},
		db(sql, ...args) { const db = new DatabaseSync(join(data, "ledger.db"), { readOnly: true }); try { return db.prepare(sql).all(...args).map((row) => ({ ...row })); } finally { db.close(); } },
		say: (text, key = `k-${Math.random()}`) => call("chat.send", { text, key }),
		async task(title) { return (await call("bot.overview")).tasks.find((task) => task.title === title); },
		cards: async (title) => (await call("bot.overview")).decisions.filter((item) => item.status === "pending" && item.kind === "choice" && (title === undefined || item.title === title)),
		answer: async (title, label) => { const [card] = await w.cards(title); await call("decision.answer", { id: card.id, option: card.options.find((option) => option.label === label).id, key: `a-${card.id}` }); },
		/** Every text that really reached the model of a task's agent, from what the session stored. */
		heard(title) {
			const rows = w.db("SELECT agents.session_file FROM agents JOIN tasks ON tasks.id=agents.task_id WHERE title=? AND session_file IS NOT NULL", title);
			return rows.flatMap(({ session_file: file }) => existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []).filter((entry) => entry.type === "custom_message" && entry.customType === "pi-bot").map((entry) => entry.content);
		},
		count: (title, words) => w.heard(title).filter((text) => text.includes(words)).length,
		panes: () => JSON.parse(execFileSync("herdr", ["--session", session, "api", "snapshot"], { env: vars, encoding: "utf8" })).result.snapshot,
	};
	for (const name of ["SIGTERM", "SIGINT"]) process.once(name, () => void w.close().finally(() => process.exit(1)));
	try {
		await start();
		for (const name of projects) await call("project.add", { name, dir: repos[name] });
	} catch (error) { await w.close(); throw error; }
	return w;
}
