#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "./ui-tree.js";

// A 1280x800 screenshot costs about 1,400 image tokens; this budget stays well below it.
const DEFAULT_MAX = 2000;
const DEFAULT_TRIES = 3;
// uiautomator waits up to 10 s for the app to go idle, so one attempt can take about 12 s.
const ATTEMPT_TIMEOUT_MS = 30000;
const EMPTY_TEXT_CHARS = 80;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: snapshot.js [-s <serial>] [-i] [--max <chars>] [--tries <n>] [--screenshot]");
  console.log("\nPrints the Android screen as text over adb: controls with the centre to tap, text and");
  console.log("scrollable areas, one per line. Nothing is installed on the device.");
  console.log("  -s <serial>        device serial (default: ANDROID_SERIAL or the only device)");
  console.log("  -i, --interactive  controls and scrollable areas only");
  console.log("  --max <chars>      output limit (default 2000)");
  console.log("  --tries <n>        UI dump attempts before falling back to a screenshot (default 3)");
  console.log("  --screenshot       also save a screenshot and print its path");
  console.log("A screenshot is taken automatically when the dump keeps failing or the screen has almost no text.");
  process.exit(0);
}

function option(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

function positive(name, fallback) {
  const value = Number(option(name, fallback));
  if (!Number.isInteger(value) || value <= 0) {
    console.error(`✗ ${name} needs a positive integer`);
    process.exit(1);
  }
  return value;
}

const serial = option("-s");
const interactiveOnly = args.includes("-i") || args.includes("--interactive");
const wantScreenshot = args.includes("--screenshot");
const maxChars = positive("--max", DEFAULT_MAX);
const tries = positive("--tries", DEFAULT_TRIES);
const remoteBase = `/data/local/tmp/pi-android-ui-${process.pid}`;

function adb(adbArgs, timeout = ATTEMPT_TIMEOUT_MS) {
  const result = spawnSync("adb", [...(serial ? ["-s", serial] : []), ...adbArgs], {
    encoding: "utf8",
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error?.code === "ENOENT") {
    console.error("✗ adb not found on PATH");
    process.exit(1);
  }
  const stderr = result.stderr ?? "";
  if (/no devices|device .* not found|more than one device|device offline|unauthorized/i.test(stderr)) {
    console.error(`✗ ${stderr.trim()}`);
    process.exit(1);
  }
  const failure = result.error ? `adb timed out after ${timeout / 1000} s` : result.status ? stderr.trim() || `adb exited ${result.status}` : "";
  return { stdout: result.stdout ?? "", failure };
}

function dump() {
  const file = `${remoteBase}.xml`;
  const script = [
    "dumpsys activity activities 2>/dev/null | grep -m1 -E 'topResumedActivity|mResumedActivity'",
    `echo "@@dump $(uiautomator dump ${file} 2>&1 | tail -n 1)"`,
    `cat ${file} 2>/dev/null`,
    `rm -f ${file}`,
  ].join("; ");
  const { stdout, failure } = adb(["shell", script]);
  const component = stdout.match(/ u\d+ ([\w.$]+\/[\w.$]+)/)?.[1] ?? "";
  const start = stdout.indexOf("<?xml");
  const xml = start >= 0 && stdout.includes("</hierarchy>") ? stdout.slice(start) : "";
  const status = stdout.match(/@@dump (.*)/)?.[1]?.trim();
  return { component, xml, error: xml ? "" : failure || status || "empty UI dump" };
}

function screenshot() {
  const remote = `${remoteBase}.png`;
  const local = join(tmpdir(), `android-ui-${Date.now()}.png`);
  // exec-out streams binary and can hang on network adb; a file on the device and a pull does not.
  const captured = adb(["shell", `screencap -p ${remote}`]);
  const pulled = captured.failure ? captured : adb(["pull", remote, local], 60000);
  adb(["shell", `rm -f ${remote}`]);
  if (pulled.failure || !existsSync(local)) return { error: pulled.failure || "screenshot was not saved" };
  return { path: local };
}

function short(component) {
  const [pkg, cls] = component.split("/");
  return cls?.startsWith(`${pkg}.`) ? `${pkg}/${cls.slice(pkg.length)}` : component;
}

function printScreenshot(reason) {
  const shot = screenshot();
  if (shot.error) {
    console.log(`screenshot failed: ${shot.error}`);
    return false;
  }
  console.log(`screenshot: ${shot.path} (${reason}; read it to see the screen)`);
  return true;
}

let attempt;
const errors = [];
for (let i = 0; i < tries; i++) {
  attempt = dump();
  if (attempt.xml) break;
  errors.push(attempt.error);
}

const header = `screen: ${short(attempt.component) || "unknown activity"}`;
if (!attempt.xml) {
  console.log(header);
  console.log(`ui tree unavailable after ${tries} tries: ${errors.at(-1)}`);
  process.exit(printScreenshot("text view unavailable, usually because the screen keeps animating") ? 0 : 1);
}

const view = describe(attempt.xml, { interactiveOnly });
const out = [`${header} ${view.width}x${view.height}${errors.length ? ` (after ${errors.length} failed dump${errors.length > 1 ? "s" : ""})` : ""}`];
let used = out[0].length;
let shown = 0;
for (const line of view.lines) {
  if (used + line.length + 1 > maxChars) break;
  out.push(line);
  used += line.length + 1;
  shown += 1;
}
if (shown < view.lines.length) out.push(`… truncated: ${view.lines.length - shown} more lines; use -i or a larger --max`);
console.log(out.join("\n"));

const mostlyVisual = view.controls === 0 && view.textChars < EMPTY_TEXT_CHARS;
if (wantScreenshot || mostlyVisual) {
  const ok = printScreenshot(wantScreenshot ? "requested" : "the screen has almost no text or controls");
  if (!ok) process.exit(1);
}
