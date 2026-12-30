import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; } };

/** The latest reviewer run herdr-subagents completed in this worktree since `since` (milliseconds). */
export function findReview(worktree, since) {
	const runs = join(worktree, ".pi", "herdr-subagents", "runs");
	if (!existsSync(runs)) return;
	let latest;
	for (const run of readdirSync(runs)) {
		const tasks = join(runs, run, "tasks");
		if (!existsSync(tasks)) continue;
		for (const name of readdirSync(tasks)) {
			const task = read(join(tasks, name, "task.json"));
			const at = Date.parse(task?.completedAt ?? "");
			if (task?.agent !== "reviewer" || task.status !== "completed" || !(at >= since) || at <= (latest?.at ?? 0)) continue;
			const report = task.currentAttemptId && readdirSync(join(tasks, name), { recursive: true })
				.filter((file) => String(file).includes(task.currentAttemptId) && String(file).endsWith(".json"))
				.map((file) => read(join(tasks, name, String(file)))).find((value) => value?.summary);
			latest = { at, summary: report?.summary ?? "" };
		}
	}
	return latest;
}
