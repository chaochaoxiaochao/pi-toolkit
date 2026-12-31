// The helpers an agent called with Herdr Subagents, read from the files they leave in its directory.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; } };
/** The helpers started in `dir` since `since`, oldest first: name, status, terminal and start time. */
export function helpers(dir, since) {
	const runs = join(dir, ".pi", "herdr-subagents", "runs");
	if (!existsSync(runs)) return [];
	return readdirSync(runs).flatMap((run) => { const tasks = join(runs, run, "tasks"); return existsSync(tasks) ? readdirSync(tasks).map((name) => read(join(tasks, name, "task.json"))) : []; })
		.filter((task) => Date.parse(task?.startedAt ?? "") >= since)
		.map((task) => ({ name: task.name, status: task.status, paneId: task.paneId ?? null, at: Date.parse(task.startedAt) })).sort((a, b) => a.at - b.at);
}
