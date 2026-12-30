#!/usr/bin/env node
/**
 * Real Pi PTY (xterm.js) & Chrome browser session recorder -> crisp PNG + H.264 MP4 + GIF.
 * Uses Chrome's native MediaRecorder (video/mp4;codecs=avc1.42E01E) with zero ffmpeg dependency.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const mediaDir = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(mediaDir, "../..");
const CHROME_BIN = [process.env.BROWSER_BIN, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!CHROME_BIN) throw new Error("Chrome/Chromium binary is required for real media recording");

const XTERM_DIR = process.env.XTERM_DIR || join(homedir(), ".pi/agent/npm/node_modules/@xterm/xterm");
for (const rel of ["lib/xterm.js", "css/xterm.css"]) {
  if (!existsSync(join(XTERM_DIR, rel))) {
    throw new Error(`Missing @xterm/xterm (${rel}). Set XTERM_DIR if installed elsewhere.`);
  }
}

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function freePort() {
  const s = netServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

export async function openChromeCdp(windowSize = "1280,820") {
  const port = await freePort();
  const profile = mkdtempSync(join(tmpdir(), "pi-media-chrome-"));
  const proc = spawn(CHROME_BIN, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    `--window-size=${windowSize}`, "about:blank",
  ], { stdio: "ignore" });

  let ws;
  try {
    for (let i = 0; i < 80; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (res.ok) break;
      } catch { /* waiting */ }
      await pause(100);
    }
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === "page");
    if (!page) throw new Error("Chrome did not expose a page target");
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId++;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression, awaitPromise = false) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "JS evaluation failed");
      return r.result?.value;
    };
    await send("Page.enable");
    await send("Runtime.enable");
    return {
      send,
      evalJs,
      close() {
        try { ws?.close(); } catch { /* ignore */ }
        try { proc.kill("SIGKILL"); } catch { /* ignore */ }
        try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore */ }
      },
    };
  } catch (err) {
    try { ws?.close(); } catch { /* ignore */ }
    try { proc.kill("SIGKILL"); } catch { /* ignore */ }
    rmSync(profile, { recursive: true, force: true });
    throw err;
  }
}

export function createStubBin(dir) {
  const binDir = join(dir, "stub-bin");
  mkdirSync(binDir, { recursive: true });
  for (const name of ["fd", "rg"]) {
    const target = join(binDir, name);
    writeFileSync(target, "#!/bin/sh\nexit 0\n");
    chmodSync(target, 0o755);
  }
  return binDir;
}

export function initNightOwlAgentDir(agentDir, extraSettings = {}) {
  mkdirSync(join(agentDir, "themes"), { recursive: true });
  copyFileSync(join(REPO_ROOT, "themes/nightowl.json"), join(agentDir, "themes/nightowl.json"));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({
    quietStartup: true,
    theme: "nightowl",
    ...extraSettings,
  }, null, 2));
}

/**
 * Encode an array of { path, durationMs } PNG frames into a standard H.264 MP4 via Chrome MediaRecorder.
 */
export async function encodeFramesToMp4(frames, outMp4, { background = "#011627", bitrate = 8_000_000, width, height, maxWidth = 1920 } = {}) {
  if (!frames.length) throw new Error("encodeFramesToMp4 requires at least one frame");
  // Read first frame dimensions via Python PIL unless explicit target size given; cap width at maxWidth (default 1920)
  const dims = (width && height)
    ? { w: Math.floor(width / 2) * 2, h: Math.floor(height / 2) * 2 }
    : JSON.parse(execFileSync("python3", [
      "-c",
      `import json, sys; from PIL import Image; im=Image.open(sys.argv[1]); mw=int(sys.argv[2]); w,h=im.width,im.height
if mw and w > mw:
    h = round(h * mw / w); w = mw
print(json.dumps({"w": (w // 2) * 2, "h": (h // 2) * 2}))`,
      frames[0].path,
      String(maxWidth),
    ], { encoding: "utf8" }));

  const token = randomUUID();
  const server = createServer((req, res) => {
    const match = req.url?.match(new RegExp(`^/${token}/frame/(\\d+)\\.png$`));
    if (match) {
      const idx = Number(match[1]);
      if (frames[idx]) {
        res.setHeader("Content-Type", "image/png");
        res.end(readFileSync(frames[idx].path));
        return;
      }
    }
    if (req.url === `/${token}/`) {
      const schedule = frames.map((f, i) => ({ url: `/${token}/frame/${i}.png`, durationMs: Math.max(50, Math.round(f.durationMs)) }));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html><body style="margin:0;background:${background}">
<canvas id="c" width="${dims.w}" height="${dims.h}"></canvas>
<script>
window.encodeVideo = async () => {
  const schedule = ${JSON.stringify(schedule)};
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");
  const loadImg = (url) => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = url;
  });
  const imgs = [];
  for (const s of schedule) imgs.push(await loadImg(s.url));

  const mimeCandidates = [
    "video/mp4;codecs=avc1.640032",
    "video/mp4;codecs=avc1.640028",
    "video/mp4;codecs=avc1.4D4028",
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mimeType) throw new Error("No MP4 MediaRecorder mimeType supported");

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const drawContain = (img) => {
    ctx.fillStyle = ${JSON.stringify(background)};
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
    const dw = Math.round(img.width * scale);
    const dh = Math.round(img.height * scale);
    const dx = Math.floor((canvas.width - dw) / 2);
    const dy = Math.floor((canvas.height - dh) / 2);
    ctx.drawImage(img, dx, dy, dw, dh);
  };

  const stream = canvas.captureStream(24);
  const mr = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: ${bitrate} });
  const chunks = [];
  mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
  const stopped = new Promise((r) => { mr.onstop = r; });

  drawContain(imgs[0]);
  mr.start(100);

  for (let i = 0; i < imgs.length; i++) {
    drawContain(imgs[i]);
    await new Promise((r) => setTimeout(r, schedule[i].durationMs));
  }
  mr.stop();
  await stopped;

  const blob = new Blob(chunks, { type: "video/mp4" });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 8192) {
    bin += String.fromCharCode(...buf.subarray(i, i + 8192));
  }
  return btoa(bin);
};
</script></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const cdp = await openChromeCdp(`${Math.max(800, dims.w + 40)},${Math.max(600, dims.h + 40)}`);
  try {
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${token}/` });
    await pause(250);
    const b64 = await cdp.evalJs("window.encodeVideo()", true);
    mkdirSync(dirname(outMp4), { recursive: true });
    writeFileSync(outMp4, Buffer.from(b64, "base64"));
    const kb = Math.round(Buffer.from(b64, "base64").length / 1024);
    console.log(`Wrote MP4 ${outMp4} (${frames.length} frames, ${dims.w}x${dims.h}, ${kb} KB)`);
  } finally {
    cdp.close();
    server.close();
  }
}

export function encodeFramesToGif(frames, outGif, maxWidth = 1200) {
  const tmpManifest = join(tmpdir(), `gif-manifest-${randomUUID()}.json`);
  try {
    writeFileSync(tmpManifest, JSON.stringify(frames));
    execFileSync("python3", [join(mediaDir, "make_gif.py"), tmpManifest, outGif, String(maxWidth)], { stdio: "inherit" });
  } finally {
    rmSync(tmpManifest, { force: true });
  }
}

/**
 * Record a real interactive Pi PTY session in Night Owl theme via xterm.js + Chrome CDP.
 */
export async function recordPiSession({
  cols = 112,
  rows = 26,
  cwd,
  agentDir,
  env = {},
  command = process.env.PI_TEST_BINARY || "pi",
  piArgs = [],
  readyText = "",
  readyTimeoutMs = 15_000,
  outDir,
  introSlides = [],
  skipEncode = false,
  keepWorkDir = false,
  run,
}) {
  const work = mkdtempSync(join(tmpdir(), "pi-rec-session-"));
  const frameDir = join(work, "frames");
  mkdirSync(frameDir, { recursive: true });
  const stubBin = createStubBin(work);
  const token = randomUUID();
  const frames = [];
  const snapshots = new Map();
  let frameIndex = 0;
  let lastBytes = null;

  const html = `<!doctype html>
<meta charset="utf-8">
<link rel="stylesheet" href="/${token}/xterm.css">
<style>
  html, body { margin: 0; background: #011627; overflow: hidden; }
  #frame { display: inline-block; padding: 18px 22px; background: #011627; }
</style>
<div id="frame"><div id="terminal"></div></div>
<script src="/${token}/xterm.js"></script>
<script>
  const term = window.term = new Terminal({
    cols: ${cols},
    rows: ${rows},
    fontSize: 15,
    lineHeight: 1.22,
    fontFamily: '"DejaVu Sans Mono", "Noto Sans Mono CJK SC", monospace',
    theme: { background: "#011627", foreground: "#d6deeb", cursor: "#80a4c2" },
    scrollback: 500,
  });
  term.open(document.getElementById("terminal"));
  term.focus();
  const s = new WebSocket("ws://" + location.host + "/${token}/pty");
  term.onData((input) => s.send(JSON.stringify({ input })));
  s.onmessage = (e) => term.write(Uint8Array.from(atob(e.data), (c) => c.charCodeAt(0)));
  window.screenText = () => Array.from({ length: term.rows }, (_, i) =>
    term.buffer.active.getLine(term.buffer.active.viewportY + i)?.translateToString(true) || ""
  ).join("\\n");
</script>`;

  let terminal;
  const server = createServer((req, res) => {
    if (req.url === `/${token}/`) { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(html); }
    else if (req.url === `/${token}/xterm.js`) { res.setHeader("Content-Type", "text/javascript"); res.end(readFileSync(join(XTERM_DIR, "lib/xterm.js"))); }
    else if (req.url === `/${token}/xterm.css`) { res.setHeader("Content-Type", "text/css"); res.end(readFileSync(join(XTERM_DIR, "css/xterm.css"))); }
    else { res.writeHead(404); res.end(); }
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, sock, head) => wss.handleUpgrade(req, sock, head, (ws) => wss.emit("connection", ws)));
  wss.on("connection", (ws) => {
    const fullArgs = [command, ...piArgs];
    terminal = spawn("python3", [join(mediaDir, "term_pty.py"), String(rows), String(cols), ...fullArgs], {
      cwd,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir,
        PI_SKIP_VERSION_CHECK: "1",
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        ...env,
        PATH: `${stubBin}:${env.PATH || process.env.PATH}`,
      },
      stdio: ["pipe", "pipe", "inherit"],
    });
    createInterface({ input: terminal.stdout }).on("line", (line) => {
      if (ws.readyState === 1) ws.send(JSON.parse(line).output);
    });
    ws.on("message", (data) => terminal.stdin.write(data + "\n"));
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const cdp = await openChromeCdp("1360,920");
  try {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 920, deviceScaleFactor: 2, mobile: false });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${token}/` });
    const screenText = () => cdp.evalJs("window.screenText ? window.screenText() : ''");
    const clipRect = async () => cdp.evalJs(`(() => {
      const r = document.getElementById("frame").getBoundingClientRect();
      return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height), scale: 1 };
    })()`);

    const waitReady = async (matcher, timeoutMs = readyTimeoutMs) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const txt = await screenText();
        const ok = typeof matcher === "function" ? matcher(txt) : (matcher instanceof RegExp ? matcher.test(txt) : txt.includes(matcher));
        if (ok && !txt.includes("Startup is still in progress")) return txt;
        await pause(120);
      }
      throw new Error(`Timed out waiting for terminal ready (${matcher}). Screen:\n${await screenText()}`);
    };

    if (readyText) await waitReady(readyText);
    else await pause(1200);
    await pause(250);

    const clip = await clipRect();
    const captureFrame = async (durationMs = 140, force = false) => {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true, clip });
      const buf = Buffer.from(shot.data, "base64");
      if (!force && lastBytes && buf.equals(lastBytes) && frames.length > 0) {
        frames[frames.length - 1].durationMs += durationMs;
        return frames[frames.length - 1].path;
      }
      const p = join(frameDir, `f_${String(frameIndex++).padStart(4, "0")}.png`);
      writeFileSync(p, buf);
      lastBytes = buf;
      frames.push({ path: p, durationMs });
      return p;
    };

    const sendRaw = async (str) => {
      await cdp.evalJs(`window.term._core.coreService.triggerDataEvent(${JSON.stringify(str)}, true)`);
    };

    const api = {
      screenText,
      capture: captureFrame,
      async hold(ms = 1200) {
        await captureFrame(ms, false);
      },
      async snap(name, holdMs = 0) {
        const p = await captureFrame(holdMs > 0 ? holdMs : 120, true);
        snapshots.set(name, p);
        return p;
      },
      async key(seq, afterMs = 200) {
        await sendRaw(seq);
        await pause(afterMs);
        await captureFrame(Math.max(120, afterMs));
      },
      async type(text, { chunkSize = 4, delayMs = 75, submit = true } = {}) {
        for (let i = 0; i < text.length; i += chunkSize) {
          const piece = text.slice(i, i + chunkSize);
          await sendRaw(piece);
          await pause(delayMs);
          await captureFrame(delayMs);
        }
        if (submit) {
          await pause(160);
          await captureFrame(180);
          await sendRaw("\r");
          await pause(120);
          await captureFrame(140);
        }
      },
      async waitFor(matcher, { timeoutMs = 15_000, pollMs = 150, record = true } = {}) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const txt = await screenText();
          if (record) await captureFrame(pollMs);
          const ok = typeof matcher === "function" ? matcher(txt) : (matcher instanceof RegExp ? matcher.test(txt) : txt.includes(matcher));
          if (ok) return txt;
          await pause(pollMs);
        }
        throw new Error(`Timed out waiting for ${matcher}. Screen:\n${await screenText()}`);
      },
    };

    await run(api);

    const allFrames = [...introSlides, ...frames];
    if (outDir && !skipEncode) {
      mkdirSync(outDir, { recursive: true });
      const heroPath = snapshots.get("screenshot") || frames[frames.length - 1].path;
      copyFileSync(heroPath, join(outDir, "screenshot.png"));
      for (const [name, src] of snapshots.entries()) {
        if (name !== "screenshot") copyFileSync(src, join(outDir, `${name}.png`));
      }
      await encodeFramesToMp4(allFrames, join(outDir, "demo.mp4"), introSlides.length ? { width: 1920, height: 1080 } : {});
      encodeFramesToGif(allFrames, join(outDir, "demo.gif"));
    }
    return { frames: allFrames, snapshots, work, outDir };
  } finally {
    try { terminal?.kill("SIGKILL"); } catch { /* ignore */ }
    cdp.close();
    server.close();
    if (!keepWorkDir) {
      try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}
