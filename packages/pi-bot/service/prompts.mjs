// Keeps every version of what the bot and its agents are told, so that a look back can tell which one was in use.
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
/** The bot's rules, its tools, every text the service sends, and the tools of an agent. */
const FILES = ["prompts/bot.md", "service/tools.mjs", "service/texts.mjs", "extensions/task.ts"];

/** Writes `prompts/<version>/` once, and a line in `prompts/log.jsonl` when another version begins. Returns the version. */
export function keepPrompts(home, files = FILES.map((name) => join(root, name)), now = Date.now()) {
	const hash = createHash("sha256");
	for (const file of files) hash.update(basename(file)).update("\0").update(readFileSync(file)).update("\0");
	const version = hash.digest("hex").slice(0, 10), dir = join(home, "prompts"), log = join(dir, "log.jsonl");
	mkdirSync(join(dir, version), { recursive: true, mode: 0o700 });
	for (const file of files) if (!existsSync(join(dir, version, basename(file)))) cpSync(file, join(dir, version, basename(file)));
	const last = existsSync(log) && readFileSync(log, "utf8").trim().split("\n").at(-1);
	if (!last || JSON.parse(last).version !== version) appendFileSync(log, `${JSON.stringify({ at: now, version })}\n`, { mode: 0o600 });
	return version;
}
