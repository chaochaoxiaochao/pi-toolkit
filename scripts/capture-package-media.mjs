#!/usr/bin/env node
/**
 * Regenerate real Pi TUI & Chrome browser media (screenshot.png, demo.mp4, demo.gif)
 * for root pi-toolkit and all 12 child packages.
 *
 * Usage:
 *   node scripts/capture-package-media.mjs                  # all 13 targets
 *   node scripts/capture-package-media.mjs acp codex-edit   # selected packages only
 *
 * When HERDR_MEDIA_WINDOW_ID is set and herdr-subagents is selected, captures a fresh
 * live Herdr window recording first via scripts/capture-herdr-subagents-media.mjs.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const selected = process.argv.slice(2);
const targets = selected.length > 0 ? selected : [
  "acp",
  "agy-account-pool",
  "background-tasks",
  "cache-export",
  "claude-cage",
  "codex-edit",
  "goal",
  "herdr-subagents",
  "openai-account-pool",
  "pi-bot",
  "scheduler",
  "worktree",
  "toolkit",
];

if (targets.includes("herdr-subagents") && process.env.HERDR_MEDIA_WINDOW_ID) {
  const captureDir = join(root, ".cache", "package-media");
  rmSync(captureDir, { recursive: true, force: true });
  mkdirSync(captureDir, { recursive: true });
  execFileSync(process.execPath, [join(root, "scripts/capture-herdr-subagents-media.mjs"), captureDir], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  const freshWebm = join(captureDir, "herdr-demo.webm");
  if (existsSync(freshWebm)) {
    copyFileSync(freshWebm, join(root, "packages/herdr-subagents/docs/demo.webm"));
  }
}

execFileSync(process.execPath, [join(root, "scripts/media/scenarios.mjs"), ...targets], {
  cwd: root,
  env: process.env,
  stdio: "inherit",
});
