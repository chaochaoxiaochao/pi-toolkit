import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = process.env["HOME"] || homedir();
export const LOG_ROOT = join(HOME, ".cache/agent-web/logs");

export function statSafe(path) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

export function findLogFileForTarget(targetId) {
  if (!targetId || !existsSync(LOG_ROOT)) return null;
  const safe = `${String(targetId).replace(/[^a-zA-Z0-9._-]/g, "_")}.jsonl`;
  const dirs = readdirSync(LOG_ROOT)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
    .map((name) => join(LOG_ROOT, name))
    .filter((path) => statSafe(path)?.isDirectory())
    .sort()
    .reverse();
  for (const dir of dirs) {
    const candidate = join(dir, safe);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function findLatestLogFile() {
  if (!existsSync(LOG_ROOT)) return null;
  const dirs = readdirSync(LOG_ROOT)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
    .map((name) => join(LOG_ROOT, name))
    .filter((path) => statSafe(path)?.isDirectory())
    .sort();
  if (dirs.length === 0) return null;
  const latestDir = dirs[dirs.length - 1];
  const files = readdirSync(latestDir)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(latestDir, name))
    .map((path) => ({ path, mtime: statSafe(path)?.mtimeMs || 0 }))
    .sort((a, b) => b.mtime - a.mtime);
  return files[0]?.path || null;
}
