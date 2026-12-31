// Three files the user owns: who the bot is, what the user likes, and extra rules. The service creates what is missing and
// never overwrites. They are read before every request, so a change counts from the next sentence.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { refuse } from "./rpc.mjs";

const TEMPLATES = fileURLToPath(new URL("../prompts/", import.meta.url));
const MAX = 64 * 1024;
export const NAMES = ["SOUL.md", "USER.md", "AGENTS.md"];

export class Persona {
	constructor(home) {
		this.dir = join(home, "workspace");
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		for (const name of NAMES) if (!existsSync(join(this.dir, name))) this.write(name, readFileSync(join(TEMPLATES, name), "utf8"));
	}
	read(name) { const path = join(this.dir, name); return existsSync(path) ? readFileSync(path, "utf8") : ""; }
	write(name, text) {
		const path = join(this.dir, name);
		writeFileSync(`${path}.new`, text, { mode: 0o600 });
		renameSync(`${path}.new`, path);
	}
	list() { return NAMES.map((name) => ({ name, text: this.read(name) })); }
	/** Saves from the phone. `before` is what the user started from: a change made on the computer meanwhile is not lost. */
	save({ name, text, before }) {
		if (!NAMES.includes(name)) throw refuse(`没有文件 ${name}`);
		if (typeof text !== "string" || text.length > MAX) throw refuse("内容太长，最多 64 KB");
		if (before !== undefined && before !== this.read(name)) throw refuse("电脑上刚改过这个文件。先返回重新打开，再改");
		this.write(name, text);
		return { name, text };
	}
	/** Adds one line to USER.md. The same line is not added twice. */
	remember(line) {
		const item = `- ${line.replace(/\s*\n\s*/g, " ").trim()}`, text = this.read("USER.md");
		if (text.split("\n").includes(item)) return;
		this.write("USER.md", `${text.trimEnd()}\n${item}\n`);
	}
}
