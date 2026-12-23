// Real Chrome regression. All profiles and state belong to a disposable HOME.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = [
  process.env.BROWSER_BIN,
  "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path) => path && !/\.exe$/i.test(path) && existsSync(path));
assert.ok(binary, "Native Chrome is required; do not use a shared Windows profile for this test");
async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}
const home = mkdtempSync(join(tmpdir(), "pi-browser-test-"));
const port = await freePort();
const otherPort = await freePort();
const env = { ...process.env, HOME: home, BROWSER_BIN: binary, BROWSER_DEBUG_HOST: "127.0.0.1", BROWSER_DEBUG_PORT: String(port) };
delete env.WSL_DISTRO_NAME;
delete env.WSL_INTEROP;
const startPath = new URL("../skills/web-browser/scripts/start.js", import.meta.url).pathname;
const statePath = join(home, ".cache/agent-web/browser/state.json");
const start = (args = [], extraEnv = {}) => {
  const result = spawnSync(process.execPath, [startPath, "--headless", ...args], { env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 25000 });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
};
let cdp;
let pid;
try {
  const first = start();
  assert.equal(first.status, 0, first.output);
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  pid = state.pid;
  const marker = join(state.userDataDir, "test-must-survive");
  writeFileSync(marker, "not disposable while Chrome is running");
  assert.equal(start().status, 0, "ordinary reuse should still work");
  for (const extraEnv of [{}, { BROWSER_DEBUG_PORT: String(otherPort) }]) {
    const reset = start(["--reset-profile"], extraEnv);
    assert.equal(reset.status, 1, "reset must reject a live profile: " + reset.output);
    assert.equal(readFileSync(marker, "utf8"), "not disposable while Chrome is running");
  }
  rmSync(statePath);
  const withoutState = start(["--reset-profile"], { BROWSER_DEBUG_PORT: String(otherPort) });
  assert.equal(withoutState.status, 1, "a live profile lock must protect missing state");
  assert.ok(existsSync(marker));
  writeFileSync(statePath, JSON.stringify(state));

  process.env.BROWSER_DEBUG_HOST = env.BROWSER_DEBUG_HOST;
  process.env.BROWSER_DEBUG_PORT = env.BROWSER_DEBUG_PORT;
  const { connect } = await import("../skills/web-browser/scripts/cdp.js");
  cdp = await connect();
  const pages = await cdp.getPages();
  const session = await cdp.attachToPage(pages[0].targetId);
  await cdp.navigate(session, "data:text/html,<title>Profile safety check</title><h1>Live profile preserved</h1>");
  assert.equal(await cdp.evaluate(session, "document.title"), "Profile safety check");
  if (process.env.BROWSER_TEST_ARTIFACT_DIR) {
    const directory = resolve(process.env.BROWSER_TEST_ARTIFACT_DIR);
    mkdirSync(directory, { recursive: true });
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, session);
    writeFileSync(join(directory, "profile-preserved.png"), Buffer.from(data, "base64"));
  }
  await cdp.send("Browser.close").catch(() => {});
  cdp.close();
  cdp = undefined;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { process.kill(pid, 0); } catch { pid = undefined; break; }
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.equal(pid, undefined, "Chrome must stop before reset is tested");
  const resetStopped = start(["--reset-profile"]);
  assert.equal(resetStopped.status, 0, resetStopped.output);
  pid = JSON.parse(readFileSync(statePath, "utf8")).pid;
  assert.equal(existsSync(marker), false, "reset must clear a stopped profile");
  cdp = await connect();

  const script = (name) => new URL(`../skills/web-browser/scripts/${name}`, import.meta.url).pathname;
  const run = (name, args = []) => spawnSync(process.execPath, [script(name), ...args], { env, encoding: "utf8", timeout: 25000 });
  const page = await cdp.attachToPage((await cdp.getPages()).at(-1).targetId);
  await cdp.navigate(page, "data:text/html," + encodeURIComponent('<title>Snapshot check</title><h1>Sign in</h1><label>Email <input value="a@b.c"></label><label>Password <input type=password value="not-printed"></label><button onclick="document.title=\'clicked\'">Continue</button>'));
  const snapshot = run("snapshot.js");
  assert.equal(snapshot.status, 0, snapshot.stderr);
  assert.match(snapshot.stdout, /^- heading "Sign in" \[level=1\]$/m);
  assert.match(snapshot.stdout, /^- textbox "Email" value="a@b\.c" \[ref=e1\]$/m);
  assert.match(snapshot.stdout, /^- textbox "Password" value="\[redacted\]" \[ref=e2\]$/m);
  assert.doesNotMatch(snapshot.stdout, /not-printed|^- text "Email"$/m, "password values and duplicate label text stay out");
  const button = snapshot.stdout.match(/^- button "Continue" \[ref=(e\d+)\]$/m)?.[1];
  assert.ok(button, snapshot.stdout);
  const click = run("eval.js", [`document.querySelector("[data-pi-ref=${button}]").click(); document.title`]);
  assert.equal(click.stdout.trim(), "clicked", click.stderr);
  assert.doesNotMatch(run("snapshot.js", ["-i"]).stdout, /heading/, "-i lists controls only");
  await cdp.navigate(page, "data:text/html," + encodeURIComponent('<title>Tall</title><h1>Top</h1><button>Top button</button><div style="height:3000px"></div><button>Bottom button</button>'));
  const top = run("snapshot.js");
  assert.doesNotMatch(top.stdout, /Bottom button/, "the default view stays inside the viewport");
  assert.match(top.stdout, /outside the viewport: 1 controls/);
  assert.match(run("snapshot.js", ["--all"]).stdout, /^- button "Bottom button" \[ref=e2\]$/m);
  await cdp.navigate(page, "data:text/html," + encodeURIComponent("<title>Chart</title><canvas width=760 height=400></canvas>"));
  const chart = run("snapshot.js");
  const shot = chart.stdout.match(/^screenshot: (\S+\.png) /m)?.[1];
  assert.ok(shot && existsSync(shot), "a mostly visual view saves a screenshot: " + chart.stdout);
  rmSync(shot);

  // screenshot.js reports unknown device before --landscape requirement.
  const badDevice = run("screenshot.js", ["--device", "nonexistent-device", "--landscape"]);
  assert.equal(badDevice.status, 1);
  assert.match(badDevice.stderr, /Unknown device preset: nonexistent-device/);
  const landscapeOnly = run("screenshot.js", ["--landscape"]);
  assert.equal(landscapeOnly.status, 1);
  assert.match(landscapeOnly.stderr, /--landscape requires --device <preset>/);

  // logs-tail.js --follow tracks UTF-16 offset instead of UTF-8 byte size so multibyte logs are not truncated.
  const { spawn } = await import("node:child_process");
  const { appendFileSync } = await import("node:fs");
  const logFile = join(home, "utf8.jsonl");
  writeFileSync(logFile, "中文初始日志一行\n", "utf8");
  const tail = spawn(process.execPath, [script("logs-tail.js"), "--file", logFile, "--follow"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let tailOut = "";
  tail.stdout.on("data", (chunk) => { tailOut += chunk.toString("utf8"); });
  try {
    for (let i = 0; i < 60 && !tailOut.includes("✓ tailing"); i++) await new Promise((done) => setTimeout(done, 50));
    assert.ok(tailOut.includes("✓ tailing"), "logs-tail did not enter follow mode: " + tailOut);
    appendFileSync(logFile, "第二行追加内容\n", "utf8");
    for (let i = 0; i < 60 && !tailOut.includes("第二行追加内容"); i++) await new Promise((done) => setTimeout(done, 50));
    assert.ok(tailOut.includes("第二行追加内容\n"), "multibyte appended log line was truncated: " + JSON.stringify(tailOut));
  } finally {
    tail.kill("SIGTERM");
  }

  console.log("PASS Chrome profile reset: live, other port, missing state, CDP navigation, stopped reset; snapshot refs, redaction, viewport scope, visual fallback; screenshot validation; UTF-8 logs-tail follow");
} finally {
  if (cdp) { await cdp.send("Browser.close").catch(() => {}); cdp.close(); }
  else if (pid) { try { process.kill(pid, "SIGTERM"); } catch {} }
  await new Promise((done) => setTimeout(done, 500));
  rmSync(home, { recursive: true, force: true });
}
