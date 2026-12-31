import { spawn } from "node:child_process";
import { run } from "./run.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Talks to one named Herdr session through its CLI. Variables from a surrounding Herdr pane would redirect the CLI, so they are dropped.
export class Herdr {
	constructor(session, env = process.env) {
		this.session = session;
		this.env = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("HERDR_")));
	}
	async cli(args, timeoutMs = 20_000) {
		const result = await run("herdr", ["--session", this.session, ...args], { env: this.env, timeoutMs });
		if (result.code !== 0) throw new Error(`herdr ${args.slice(0, 2).join(" ")}: ${(result.stderr || result.stdout).trim().slice(0, 500) || `exit ${result.code}`}`);
		return result.stdout.trim() ? JSON.parse(result.stdout).result : undefined;
	}
	async snapshot() { return (await this.cli(["api", "snapshot"])).snapshot; }
	/** The agents in the user's other running sessions. */
	async others() {
		const { sessions } = JSON.parse((await run("herdr", ["session", "list", "--json"], { env: this.env })).stdout), found = [];
		for (const { name, running } of sessions) {
			if (!running || name === this.session) continue;
			const { agents } = await new Herdr(name, this.env).snapshot().catch(() => ({ agents: [] }));
			for (const item of agents) found.push({ session: name, agent: item.agent, status: item.agent_status, cwd: item.foreground_cwd ?? item.cwd, title: item.terminal_title_stripped });
		}
		return found;
	}
	async ensureServer() {
		if (await this.snapshot().then(() => true, () => false)) return;
		spawn("herdr", ["--session", this.session, "server"], { env: this.env, detached: true, stdio: "ignore" }).unref();
		for (let i = 0; i < 100; i++) {
			await sleep(100);
			if (await this.snapshot().then(() => true, () => false)) return;
		}
		throw new Error(`Herdr 会话 ${this.session} 没有启动`);
	}
	/** A task is a tab. `workspace` names the workspace that is made when there is none yet: a project has one for all its tasks. */
	async createPane({ workspaceId, workspace, cwd, label, env }) {
		const args = workspaceId ? ["tab", "create", "--workspace", workspaceId, "--label", label] : ["workspace", "create", "--label", workspace ?? label];
		args.push("--cwd", cwd, "--no-focus");
		for (const [key, value] of Object.entries(env)) args.push("--env", `${key}=${value}`);
		const result = await this.cli(args), paneId = result.root_pane?.pane_id, id = workspaceId ?? result.workspace?.workspace_id;
		if (!paneId || !id) throw new Error("Herdr 没有返回新终端的编号");
		// The name is for people. Without it the terminal works all the same.
		if (!workspaceId && result.tab?.tab_id) await this.cli(["tab", "rename", result.tab.tab_id, label]).catch((error) => console.error(error.message));
		return { paneId, workspaceId: id };
	}
	startPi(name, paneId, args) { return this.cli(["agent", "start", name, "--kind", "pi", "--pane", paneId, "--timeout", "60000", "--", ...args], 75_000); }
	async closePane(paneId) {
		await this.cli(["pane", "close", paneId]).catch((error) => { if (!/not[_ -]?found|unknown pane/i.test(error.message)) throw error; });
	}
}
