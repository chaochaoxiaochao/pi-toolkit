// Register Pi's global AGENTS.md as an Antigravity (AGY) global rule file.
// AGY reads ~/.gemini/config/rules.json `entries[].path`; only touch it when AGY's config dir exists.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function registerAgyRules({ home = homedir(), rulesFile = join(home, ".pi", "agent", "AGENTS.md") } = {}) {
  const configDir = join(home, ".gemini", "config");
  if (!existsSync(configDir)) return { status: "no-agy" };
  const target = join(configDir, "rules.json");
  const config = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : {};
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error(`${target} must contain a JSON object`);
  if (config.entries !== undefined && !Array.isArray(config.entries)) throw new Error(`${target} entries must be an array`);
  const expand = (path) => resolve(typeof path === "string" && path.startsWith("~/") ? join(home, path.slice(2)) : String(path));
  const entries = config.entries ?? [];
  if (entries.some((entry) => expand(entry?.path) === resolve(rulesFile))) return { status: "present", path: target };
  config.entries = [...entries, { path: rulesFile }];
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  renameSync(temp, target);
  return { status: "added", path: target };
}
