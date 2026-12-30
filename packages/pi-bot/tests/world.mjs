// A service on a temporary ledger with a fake main conversation. Nothing here starts Herdr or Pi.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotService } from "../service/bot-service.mjs";

const peer = { notify() {}, socket: { destroy() {} } };

export async function world(t) {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-test-"));
	const repo = join(home, "repo");
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
	const service = new BotService({ home: join(home, "bot"), config: { maxPartners: 3, bot: {} }, session: "unused" });
	service.pump = () => {}; // no side effects: only the ledger's decisions are under test
	service.newAgent({ role: "main", state: "open" });
	service.links.set(service.mainAgent().id, { peer });
	await service.addProject({ name: "shop", dir: repo });
	t.after(() => { service.stopped = true; service.db.close(); rmSync(home, { recursive: true, force: true }); });
	let key = 0;
	const tool = (name, args) => service.tool(service.mainAgent(), { name, args, key: String(++key) }).text;
	const dispatch = (title) => { tool("task_dispatch", { project: "shop", title, goal: title }); return service.db.get("SELECT MAX(id) AS id FROM tasks").id; };
	return { service, home, repo, tool, dispatch, status: (id) => service.task(id).status };
}
