#!/usr/bin/env node

import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { connect } from "./cdp.js";

const DEBUG_HOST = process.env.BROWSER_DEBUG_HOST || "localhost";
const DEBUG_PORT = Number(process.env.BROWSER_DEBUG_PORT || 9222);

if (!Number.isInteger(DEBUG_PORT) || DEBUG_PORT < 1 || DEBUG_PORT > 65535) {
  console.error("✗ Invalid BROWSER_DEBUG_PORT (expected 1-65535)");
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: stop.js");
  console.log("\nStops the managed Chrome instance and background log watcher for this port.");
  process.exit(0);
}
if (args.length > 0) {
  console.error(`✗ Unknown argument: ${args[0]}`);
  console.log("Usage: stop.js");
  process.exit(1);
}

const HOME = process.env["HOME"] || homedir();
const CACHE_ROOT = join(HOME, ".cache", "agent-web");
const STATE_FILE = join(CACHE_ROOT, "browser", "state.json");
const WATCH_PID_FILE = join(CACHE_ROOT, "logs", ".pid");

function isProcessAlive(pid) {
  if (!pid || typeof pid !== "number") return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

function readState() {
  if (!existsSync(STATE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

function removeFile(path) {
  try {
    rmSync(path, { force: true });
  } catch {
    // ignore
  }
}

async function isDebugEndpointUp() {
  try {
    const response = await fetch(`http://${DEBUG_HOST}:${DEBUG_PORT}/json/version`);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitUntil(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return check();
}

async function stopWatcher() {
  if (!existsSync(WATCH_PID_FILE)) return;
  let pid = null;
  try {
    pid = Number(readFileSync(WATCH_PID_FILE, "utf8").trim());
  } catch {
    // ignore
  }
  if (pid && isProcessAlive(pid)) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // ignore
    }
    await waitUntil(() => !isProcessAlive(pid), 2000);
  }
  removeFile(WATCH_PID_FILE);
}

const state = readState();
const endpointUp = await isDebugEndpointUp();
const managedOnPort =
  state?.port === DEBUG_PORT &&
  (state.external === true || (state.pid && isProcessAlive(state.pid)));

if (endpointUp && !managedOnPort) {
  console.error(`✗ Debugging endpoint :${DEBUG_PORT} is used by an unknown instance`);
  console.error("  Refusing to stop Chrome without matching launcher state.");
  process.exit(1);
}

if (!endpointUp && !managedOnPort) {
  if (state && (!state.pid || !isProcessAlive(state.pid))) {
    removeFile(STATE_FILE);
  }
  await stopWatcher();
  console.log(`✓ Chrome is not running on :${DEBUG_PORT}`);
  process.exit(0);
}

if (endpointUp) {
  try {
    const cdp = await connect(3000);
    await cdp.send("Browser.close", {}, null, 3000).catch(() => {});
    cdp.close();
  } catch {
    // Fall back to process signal below when local pid is known.
  }
}

const stopped = await waitUntil(async () => {
  const pidGone = !state?.pid || !isProcessAlive(state.pid);
  return pidGone && !(await isDebugEndpointUp());
}, 5000);

if (!stopped && state?.pid && isProcessAlive(state.pid)) {
  try {
    process.kill(state.pid, "SIGTERM");
  } catch {
    // ignore
  }
  await waitUntil(() => !isProcessAlive(state.pid), 3000);
}

if (await isDebugEndpointUp()) {
  console.error(`✗ Chrome on :${DEBUG_PORT} did not stop cleanly`);
  process.exit(1);
}

removeFile(STATE_FILE);
await stopWatcher();
console.log(`✓ Chrome stopped on :${DEBUG_PORT}`);
