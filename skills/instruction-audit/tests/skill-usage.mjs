import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "skill-usage.mjs");
const root = mkdtempSync(join(tmpdir(), "instruction-audit-usage-"));
try {
	const now = new Date().toISOString();
	const line = (message) => JSON.stringify({ type: "message", timestamp: now, message });
	const explicit = line({ role: "user", content: [{ type: "text", text: '<skill name="tapd" location="/x/skills/tapd/SKILL.md">\nbody\n</skill>\nquery' }] });
	const modelRead = (path) => line({ role: "assistant", content: [{ type: "toolCall", id: "1", name: "read", arguments: { path } }] });
	const otherTool = line({ role: "assistant", content: [{ type: "toolCall", id: "2", name: "edit", arguments: { path: "/x/skills/herdr/SKILL.md" } }] });
	mkdirSync(join(root, "--project-a--"));
	mkdirSync(join(root, "--project-b--"));
	writeFileSync(join(root, "--project-a--", "one.jsonl"), [explicit, modelRead("/x/skills/tapd/SKILL.md"), modelRead("/x/skills/web-browser/SKILL.md"), otherTool, "not json SKILL.md"].join("\n"));
	writeFileSync(join(root, "--project-b--", "two.jsonl"), [modelRead("/y/skills/tapd/SKILL.md"), modelRead("/y/skills/tapd/references/a.md")].join("\n"));

	const report = JSON.parse(execFileSync(process.execPath, [script, "--sessions", root, "--json", "tapd", "web-browser", "herdr"], { encoding: "utf8" }));
	assert.equal(report.sessionFiles, 2);
	const byName = Object.fromEntries(report.skills.map((skill) => [skill.name, skill]));
	assert.deepEqual({ ...byName.tapd, last: undefined }, { name: "tapd", explicit: 1, modelRead: 2, sessions: 2, last: undefined });
	assert.equal(byName["web-browser"].modelRead, 1);
	assert.equal(byName.herdr.sessions, 0, "editing a SKILL.md is not a skill load");

	assert.throws(() => execFileSync(process.execPath, [script, "--days", "0"], { stdio: "pipe" }), /positive number/);
} finally {
	rmSync(root, { recursive: true, force: true });
}
console.log("PASS instruction-audit skill usage counts explicit and model loads per session and ignores other tools");
