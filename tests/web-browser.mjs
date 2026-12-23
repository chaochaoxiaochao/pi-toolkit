// Real Chrome regression. All profiles and state belong to a disposable HOME.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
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

  // key.js dispatches real CDP keyboard events, reports focus-visible & refs, and fires trusted events.
  await cdp.navigate(
    page,
    "data:text/html," +
      encodeURIComponent(
        `<title>Key check</title><script>window.__events=[];window.addEventListener("keydown",e=>window.__events.push({k:e.key,ctrl:e.ctrlKey,trusted:e.isTrusted}));</script>` +
          `<label>Email <input id="em"></label><label>Note <input id="nt"></label>` +
          `<button id="go" onclick="window.__clicked=event.isTrusted">Submit</button>`,
      ),
  );
  const keySnap = run("snapshot.js");
  assert.equal(keySnap.status, 0, keySnap.stderr);
  const tab3 = run("key.js", ["Tab", "--repeat", "3"]);
  assert.equal(tab3.status, 0, tab3.stderr);
  assert.match(tab3.stdout, /^1\. Tab -> input\[text\] "Email" \[ref=e1\] focus-visible=true$/m);
  assert.match(tab3.stdout, /^2\. Tab -> input\[text\] "Note" \[ref=e2\] focus-visible=true$/m);
  assert.match(tab3.stdout, /^3\. Tab -> button "Submit" \[ref=e3\] focus-visible=true$/m);
  const shiftTab = run("key.js", ["Shift+Tab"]);
  assert.equal(shiftTab.status, 0, shiftTab.stderr);
  assert.match(shiftTab.stdout, /^✓ Shift\+Tab -> input\[text\] "Note" \[ref=e2\] focus-visible=true$/m);
  assert.equal(run("key.js", ["Tab"]).status, 0);
  const enter = run("key.js", ["Enter"]);
  assert.equal(enter.status, 0, enter.stderr);
  assert.equal(run("eval.js", ["window.__clicked"]).stdout.trim(), "true", "Enter must fire a trusted button click");
  const ctrlK = run("key.js", ["Control+k"]);
  assert.equal(ctrlK.status, 0, ctrlK.stderr);
  const ctrlSeen = run("eval.js", ['window.__events.some(e => e.k === "k" && e.ctrl && e.trusted)']);
  assert.equal(ctrlSeen.stdout.trim(), "true", "Control+k must fire a trusted keydown");
  assert.equal(run("key.js", ["BadMod+Tab"]).status, 1);
  assert.equal(run("key.js", ["Tab", "--repeat", "0"]).status, 1);

  const runAsync = (name, args = []) =>
    new Promise((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, [script(name), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
      child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      const timer = setTimeout(() => { child.kill("SIGKILL"); }, 25000);
      child.on("error", (err) => { clearTimeout(timer); rejectRun(err); });
      child.on("close", (status) => { clearTimeout(timer); resolveRun({ status, stdout, stderr }); });
    });

  // watch.js headers/ExtraInfo, net-summary.js --headers/--cookies, and nav.js --clean isolation.
  const httpServer = createHttpServer((req, res) => {
    if (req.url === "/set") {
      res.writeHead(200, {
        "Content-Type": "text/html",
        "Connection": "close",
        "X-Debug-Id": "req-42",
        "Set-Cookie": [
          "sid=secret-token-123; Path=/; HttpOnly; SameSite=Lax",
          "bad_dom=blocked-val; Domain=other.example; Path=/",
        ],
      });
      res.end("<title>Set Cookie</title><p>cookies set</p>");
      return;
    }
    if (req.url === "/check") {
      res.writeHead(200, { "Content-Type": "text/plain", "Connection": "close", "X-Check": "yes" });
      res.end(`cookie=${req.headers.cookie || "NONE"}`);
      return;
    }
    res.writeHead(404, { "Connection": "close" });
    res.end("not found");
  });
  await new Promise((done) => httpServer.listen(0, "127.0.0.1", done));
  const httpPort = httpServer.address().port;
  const watchPidPath = join(home, ".cache/agent-web/logs/.pid");
  try {
    // Wait for watch.js spawned by start.js to be ready.
    for (let i = 0; i < 60 && !existsSync(watchPidPath); i++) await new Promise((done) => setTimeout(done, 50));
    assert.ok(existsSync(watchPidPath), "watch.js pid file should exist");

    assert.equal((await runAsync("nav.js", [`http://127.0.0.1:${httpPort}/set`])).status, 0);
    await new Promise((done) => setTimeout(done, 300));
    assert.equal((await runAsync("nav.js", [`http://127.0.0.1:${httpPort}/check`])).status, 0);
    await new Promise((done) => setTimeout(done, 300));
    assert.match((await runAsync("eval.js", ["document.body.textContent"])).stdout, /cookie=sid=secret-token-123/);

    // Compact main log (logs-tail.js) must not bloat with raw headers or cookie secrets.
    const tailDump = await runAsync("logs-tail.js");
    assert.equal(tailDump.status, 0, tailDump.stderr);
    assert.doesNotMatch(tailDump.stdout, /secret-token-123|x-debug-id/i, "default logs must stay compact and redacted");

    // Default net-summary reports blocked cookie count.
    const summary = await runAsync("net-summary.js");
    assert.equal(summary.status, 0, summary.stderr);
    assert.match(summary.stdout, /blocked cookies: [1-9]/);

    // --headers shows custom headers, redacted cookies, attributes, and blocked reason.
    const hdrs = await runAsync("net-summary.js", ["--headers", "/set"]);
    assert.equal(hdrs.status, 0, hdrs.stderr);
    assert.match(hdrs.stdout, /x-debug-id=req-42/);
    assert.match(hdrs.stdout, /set-cookie=.*sid=\[redacted\].*HttpOnly.*SameSite=Lax/);
    assert.doesNotMatch(hdrs.stdout, /secret-token-123|sec-ch-ua=/, "default --headers must redact secrets and skip boilerplate");
    assert.match(hdrs.stdout, /blocked\(res\): bad_dom \[InvalidDomain\]/);

    // --headers --raw shows unredacted cookie values.
    const hdrsRaw = await runAsync("net-summary.js", ["--headers", "/set", "--raw"]);
    assert.equal(hdrsRaw.status, 0, hdrsRaw.stderr);
    assert.match(hdrsRaw.stdout, /sid=secret-token-123/);

    // --cookies reads live HttpOnly cookies (redacted by default) + blocked cookies.
    const cookies = await runAsync("net-summary.js", ["--cookies"]);
    assert.equal(cookies.status, 0, cookies.stderr);
    assert.match(cookies.stdout, /^- sid=\[redacted\] \(.*HttpOnly.*SameSite=Lax\)$/m);
    assert.doesNotMatch(cookies.stdout, /secret-token-123/);
    assert.match(cookies.stdout, /blocked \(/);
    assert.match(cookies.stdout, /bad_dom \[InvalidDomain\]/);

    const cookiesRaw = await runAsync("net-summary.js", ["--cookies", "--raw"]);
    assert.equal(cookiesRaw.status, 0, cookiesRaw.stderr);
    assert.match(cookiesRaw.stdout, /^- sid=secret-token-123 \(/m);

    // nav.js --clean opens an isolated context with zero leaked cookies without restarting Chrome.
    assert.equal((await runAsync("nav.js", [`http://127.0.0.1:${httpPort}/check`, "--new", "--clean"])).status, 1);
    const cleanNav = await runAsync("nav.js", [`http://127.0.0.1:${httpPort}/check`, "--clean"]);
    assert.equal(cleanNav.status, 0, cleanNav.stderr);
    assert.match(cleanNav.stdout, /Opened \(clean context\):/);
    await new Promise((done) => setTimeout(done, 300));
    assert.match((await runAsync("eval.js", ["document.body.textContent"])).stdout, /cookie=NONE/, "--clean context must not inherit cookies");
    const cleanCookies = await runAsync("net-summary.js", ["--cookies"]);
    assert.equal(cleanCookies.status, 0, cleanCookies.stderr);
    assert.match(cleanCookies.stdout, /^cookies \(0\):$/m);
    const cleanHdrs = await runAsync("net-summary.js", ["--headers", "/check"]);
    assert.equal(cleanHdrs.status, 0, cleanHdrs.stderr);
    assert.match(cleanHdrs.stdout, /x-check=yes/, "watch.js must capture headers in --clean browser contexts");
  } finally {
    httpServer.closeAllConnections?.();
    await new Promise((done) => httpServer.close(done));
  }

  // Close our test CDP connection before testing stop.js.
  cdp.close();
  cdp = undefined;

  // stop.js refuses to kill Chrome when launcher state is missing, then cleanly stops Chrome + watch.js.
  const savedState = readFileSync(statePath, "utf8");
  rmSync(statePath);
  const stopUnknown = run("stop.js");
  assert.equal(stopUnknown.status, 1, "stop.js must refuse unknown Chrome instances");
  assert.match(stopUnknown.stderr, /unknown instance/);
  writeFileSync(statePath, savedState);

  const watchPid = existsSync(watchPidPath) ? Number(readFileSync(watchPidPath, "utf8").trim()) : null;
  const stopped = run("stop.js");
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.match(stopped.stdout, /Chrome stopped/);
  assert.equal(existsSync(statePath), false, "stop.js must remove state.json");
  let chromeStillUp = false;
  try { process.kill(pid, 0); chromeStillUp = true; } catch {}
  assert.equal(chromeStillUp, false, "stop.js must terminate managed Chrome");
  pid = undefined;
  if (watchPid) {
    let watchStillUp = false;
    try { process.kill(watchPid, 0); watchStillUp = true; } catch {}
    assert.equal(watchStillUp, false, "stop.js must stop watch.js");
  }
  const stopAgain = run("stop.js");
  assert.equal(stopAgain.status, 0, stopAgain.stderr);
  assert.match(stopAgain.stdout, /not running/);

  console.log("PASS Chrome profile reset, stop.js, snapshot, screenshot, UTF-8 logs-tail, key.js, headers/cookies, clean context");
} finally {
  if (cdp) { await cdp.send("Browser.close").catch(() => {}); cdp.close(); }
  else if (pid) { try { process.kill(pid, "SIGTERM"); } catch {} }
  await new Promise((done) => setTimeout(done, 500));
  rmSync(home, { recursive: true, force: true });
}
