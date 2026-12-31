// A service on a temporary ledger, without the bot's conversation. Nothing here starts Herdr, Pi or a model.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotService } from "../service/bot-service.mjs";

export async function world(t) {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-test-"));
	const repo = join(home, "repo");
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
	const service = new BotService({ home: join(home, "bot"), config: { maxPartners: 3, bot: {} }, session: "unused" });
	service.pump = () => {}; // no side effects: only the ledger's decisions are under test
	service.talk = async () => {}; // messages stay in the ledger
	service.bot = { main: { id: 1 }, state: () => ({ busy: false }), messages: async () => [], abort: async () => {}, withdraw: async () => {}, close: async () => {} };
	await service.addProject({ name: "shop", dir: repo });
	t.after(() => { service.stopped = true; service.db.close(); rmSync(home, { recursive: true, force: true }); });
	let key = 0;
	/** A tool call of the bot. By default the user has just said something. */
	const tool = (name, args, turn = {}) => service.tool({ name, args, key: String(++key), conversation: 1, spoke: true, tasks: [], ...turn });
	const dispatch = async (title, args = {}, turn) => { await tool("task_dispatch", { project: "shop", title, goal: title, ...args }, turn); return service.db.get("SELECT MAX(id) AS id FROM tasks").id; };
	/** Puts a task into a state without going through what leads there. */
	const put = (id, status) => service.db.update("tasks", id, { status, ...(status === "queued" ? {} : { queued_at: null }) });
	return { put, service, home, repo, tool, dispatch, status: (id) => service.task(id).status };
}
