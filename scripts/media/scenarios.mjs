#!/usr/bin/env node
/**
 * Real interactive Pi TUI & browser media scenarios for root pi-toolkit + all 12 child packages.
 * Usage: node scripts/media/scenarios.mjs [slug ...]
 */
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { connect } from "node:net";
import { dirname, join, resolve } from "node:path";
import {
  REPO_ROOT,
  encodeFramesToGif,
  encodeFramesToMp4,
  initNightOwlAgentDir,
  openChromeCdp,
  pause,
  recordPiSession,
} from "./recorder.mjs";
import { acpDiagramHtml, claudeCageDiagramHtml, renderHtmlToPng, toolkitOverviewHtml } from "./diagrams.mjs";

const USER_BOX = join(REPO_ROOT, "extensions/user-message-box/index.ts");

function writeDemoProvider(filePath, { providerId = "demo", api = "demo-api", modelId = "gpt-5.4-codex", handlerSource }) {
  writeFileSync(filePath, `
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function mkMsg(content: any[], stopReason: "stop" | "toolUse", input = 14200, output = 160, cacheRead = 12800): AssistantMessage {
  return {
    role: "assistant", content, api: ${JSON.stringify(api)}, provider: ${JSON.stringify(providerId)}, model: ${JSON.stringify(modelId)},
    usage: { input, output, cacheRead, cacheWrite: 0, totalTokens: input + output + cacheRead, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason, timestamp: Date.now(),
  };
}

async function streamText(stream: any, text: string, input = 14200, output = 160, cacheRead = 12800) {
  const partial = mkMsg([{ type: "text", text: "" }], "stop", input, output, cacheRead);
  stream.push({ type: "start", partial });
  stream.push({ type: "text_start", contentIndex: 0, partial });
  const words = text.match(/\\S+\\s*/g) || [text];
  let acc = "";
  for (let i = 0; i < words.length; i += 3) {
    const delta = words.slice(i, i + 3).join("");
    acc += delta;
    partial.content[0].text = acc;
    stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
    await new Promise((r) => setTimeout(r, 45));
  }
  stream.push({ type: "text_end", contentIndex: 0, content: text, partial });
  stream.push({ type: "done", reason: "stop", message: partial });
}

async function emitToolCalls(stream: any, calls: Array<{ id: string; name: string; arguments: Record<string, any> }>) {
  const content: any[] = [];
  const partial = mkMsg(content, "toolUse");
  stream.push({ type: "start", partial });
  for (let i = 0; i < calls.length; i++) {
    const tc = { type: "toolCall", ...calls[i] };
    content.push(tc);
    stream.push({ type: "toolcall_start", contentIndex: i, partial });
    stream.push({ type: "toolcall_end", contentIndex: i, toolCall: tc, partial });
    await new Promise((r) => setTimeout(r, 80));
  }
  stream.push({ type: "done", reason: "toolUse", message: partial });
}

export default function (pi: ExtensionAPI) {
  pi.registerProvider(${JSON.stringify(providerId)}, {
    baseUrl: "http://127.0.0.1:1",
    apiKey: "demo-key",
    api: ${JSON.stringify(api)},
    models: [{
      id: ${JSON.stringify(modelId)}, name: ${JSON.stringify(modelId)},
      reasoning: false, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 256000, maxTokens: 8192,
    }],
    streamSimple(_model, context) {
      const stream = createAssistantMessageEventStream();
      (async () => {
        ${handlerSource}
      })().catch((err) => {
        const msg = mkMsg([], "stop");
        msg.stopReason = "error";
        (msg as any).errorMessage = String(err);
        stream.push({ type: "error", reason: "error", error: msg });
      });
      return stream;
    },
  });
}
`);
}

/** Annotate a captured PNG with a crisp bottom-left callout box & banner via Python PIL (HiDPI aware). */
function annotateBottomLeft(srcPng, outPng, { badgeText, detailText, accent = "#7fdbca", boxHeight = 36, boxWidth = 240 }) {
  execFileSync("python3", ["-c", `
import sys
from PIL import Image, ImageDraw, ImageFont

src, dst, badge, detail, accent, bh, bw = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], int(sys.argv[6]), int(sys.argv[7])
im = Image.open(src).convert("RGBA")
w, h = im.size
s = 2.0 if w > 1500 else 1.0
sc = lambda v: int(round(v * s))
overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
draw = ImageDraw.Draw(overlay)
font_b = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", sc(16))
font_r = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", sc(15))

# Highlight rectangle around bottom-left footer status
rx1, ry1, rx2, ry2 = sc(12), h - sc(bh + 12), sc(12 + bw), h - sc(8)
draw.rounded_rectangle((rx1, ry1, rx2, ry2), radius=sc(8), outline=accent, width=sc(3))

# Callout pill floating cleanly above the highlight rectangle
cx1, cy1, cx2, cy2 = sc(16), ry1 - sc(68), min(w - sc(16), sc(680)), ry1 - sc(16)
draw.rounded_rectangle((cx1, cy1, cx2, cy2), radius=sc(10), fill=(7, 30, 51, 240), outline=accent, width=sc(2))
draw.text((cx1 + sc(14), cy1 + sc(8)), badge, font=font_b, fill=accent)
draw.text((cx1 + sc(14), cy1 + sc(31)), detail, font=font_r, fill="#e2eef9")
# Arrow pointer down toward bottom-left status
ax = rx1 + sc(60)
draw.line((ax, cy2, ax, ry1 - sc(2)), fill=accent, width=sc(3))
draw.polygon([(ax - sc(8), ry1 - sc(10)), (ax + sc(8), ry1 - sc(10)), (ax, ry1 - sc(1))], fill=accent)

out = Image.alpha_composite(im, overlay).convert("RGB")
out.save(dst)
`, srcPng, outPng, badgeText, detailText, accent, String(boxHeight), String(boxWidth)]);
}

/** 1. Root @maxiaochao/pi-toolkit — Unified overview poster + multi-chapter showcase reel */
async function recordToolkit() {
  const work = mkdtempSync(join(tmpdir(), "media-toolkit-reel-"));
  const outDir = join(REPO_ROOT, "docs");
  mkdirSync(outDir, { recursive: true });
  try {
    const posterPath = join(outDir, "screenshot.png");
    await renderHtmlToPng(toolkitOverviewHtml(), posterPath);

    const chapters = [
      { idx: "1/5", title: "Herdr Subagents", desc: "Parallel interactive Pi panes with Personas & clickable Fleet navigation", img: join(REPO_ROOT, "packages/herdr-subagents/docs/screenshot.png"), ms: 2600 },
      { idx: "2/5", title: "Background Tasks", desc: "Non-blocking local shells, Alt+J inspector & idle prompt-cache warming", img: join(REPO_ROOT, "packages/background-tasks/docs/shell-list.png"), ms: 1600 },
      { idx: "2/5", title: "Background Tasks · Live Details", desc: "Aligned Status, Runtime, Command & live tail with one-key stop (x)", img: join(REPO_ROOT, "packages/background-tasks/docs/screenshot.png"), ms: 1800 },
      { idx: "3/5", title: "Codex Edit (apply_patch)", desc: "Model-aware routing: bottom-left flips editor: edit → editor: apply_patch", img: join(REPO_ROOT, "packages/codex-edit/docs/screenshot.png"), ms: 2600 },
      { idx: "4/5", title: "Cache Export", desc: "/cache_export generates an offline Tau-style HTML cache diagnostics dashboard", img: join(REPO_ROOT, "packages/cache-export/docs/cover.png"), ms: 2400 },
      { idx: "5/5", title: "Worktree & Scheduler", desc: "/worktree start switches live Pi sessions into isolated branches without losing history", img: join(REPO_ROOT, "packages/worktree/docs/screenshot.png"), ms: 2000 },
      { idx: "5/5", title: "Worktree & Scheduler", desc: "/schedule queues session-scoped recurring prompts with a live widget above the editor", img: join(REPO_ROOT, "packages/scheduler/docs/screenshot.png"), ms: 1800 },
    ];

    const frames = [{ path: posterPath, durationMs: 2800 }];
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      if (!existsSync(ch.img)) continue;
      const b64 = readFileSync(ch.img).toString("base64");
      const slidePath = join(work, `ch_${i}.png`);
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        *{box-sizing:border-box;margin:0;padding:0}
        html,body{width:1280px;height:720px;overflow:hidden;background:#011627;color:#e6f0fa;font-family:"Inter","Noto Sans CJK SC","DejaVu Sans",sans-serif}
        .wrap{width:1280px;height:720px;padding:22px 32px;display:flex;flex-direction:column;gap:14px}
        .bar{display:flex;align-items:center;justify-content:space-between;background:#071e33;border:1px solid #1f4463;border-radius:10px;padding:10px 18px}
        .left{display:flex;align-items:center;gap:12px}
        .tag{background:rgba(127,219,202,0.16);color:#7fdbca;border:1px solid rgba(127,219,202,0.4);padding:3px 10px;border-radius:999px;font-family:"DejaVu Sans Mono",monospace;font-size:13px;font-weight:700}
        .bar h2{font-size:19px;font-weight:800;color:#fff}
        .bar p{font-size:14px;color:#93b4d2}
        .stage{flex:1;display:flex;align-items:center;justify-content:center;background:#010f1d;border:1px solid #1d3b53;border-radius:12px;overflow:hidden;padding:8px}
        .stage img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px}
      </style></head><body><div class="wrap">
        <div class="bar"><div class="left"><span class="tag">pi-toolkit · ${ch.idx}</span><h2>${ch.title}</h2></div><p>${ch.desc}</p></div>
        <div class="stage"><img src="data:image/png;base64,${b64}"></div>
      </div></body></html>`;
      await renderHtmlToPng(html, slidePath, 1280, 720, 2);
      frames.push({ path: slidePath, durationMs: ch.ms });
    }
    await encodeFramesToMp4(frames, join(outDir, "demo.mp4"), { width: 1920, height: 1080 });
    encodeFramesToGif(frames, join(outDir, "demo.gif"), 1200);
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 2. @maxiaochao/pi-acp (Architecture diagram intro + real ACP extension + offline ACP fixture) */
async function recordAcp() {
  const work = mkdtempSync(join(tmpdir(), "media-acp-"));
  try {
    const archPath = join(REPO_ROOT, "packages/acp/docs/architecture.png");
    await renderHtmlToPng(acpDiagramHtml(), archPath);
    const projectDir = join(work, "demo-app");
    const agentDir = join(work, "agent");
    mkdirSync(projectDir, { recursive: true });
    initNightOwlAgentDir(agentDir);
    writeFileSync(join(agentDir, "acp.json"), JSON.stringify({
      agents: { agy: { command: join(REPO_ROOT, "packages/acp/tests/fixture.mjs") } },
    }));

    await recordPiSession({
      cols: 110, rows: 28, cwd: projectDir, agentDir,
      env: { PI_HERDR_SUBAGENTS_CHILD: "" },
      piArgs: [
        "-ne", "-ns", "--no-mcp", "--no-context-files", "--no-session",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/acp/extensions/acp.ts"),
        "--model", "agy/fixture", "--thinking", "low", "--tui-mode", "fullscreen",
      ],
      readyText: "fixture",
      outDir: join(REPO_ROOT, "packages/acp/docs"),
      introSlides: [{ path: archPath, durationMs: 3200 }],
      async run(s) {
        await s.hold(350);
        await s.type("Inspect the project and run the tests.", { chunkSize: 4, delayMs: 65 });
        await s.waitFor("All three checks passed.");
        await s.hold(900);
        // Press Ctrl+O to expand native Pi tool cards
        await s.key("\x0f", 350);
        await s.waitFor("node --test");
        await s.hold(1300);
        await s.snap("screenshot", 1200);
        // Demonstrate interactive ask_question Pi dialogs
        await s.type("ask", { chunkSize: 2, delayMs: 90 });
        await s.waitFor("1/2 · Drink?");
        await s.hold(800);
        await s.key("\x1b[B", 350);
        await s.hold(450);
        await s.key("\r", 350);
        await s.waitFor("2/2 · Languages?");
        await s.hold(700);
        await s.key(" ", 350);
        await s.key("\x1b[B", 300);
        await s.key(" ", 350);
        await s.key("\x1b[B", 300);
        await s.key("\r", 350);
        await s.waitFor("Your answer");
        await s.type("Rust", { chunkSize: 1, delayMs: 120 });
        await s.waitFor("Recorded answers:");
        await s.hold(1500);
      },
    });
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 3. @maxiaochao/pi-background-tasks */
async function recordBackgroundTasks() {
  const work = mkdtempSync(join(tmpdir(), "media-bg-"));
  try {
    const projectDir = join(work, "app");
    const agentDir = join(work, "agent");
    mkdirSync(projectDir, { recursive: true });
    initNightOwlAgentDir(agentDir);
    copyFileSync(join(REPO_ROOT, "packages/background-tasks/tests/fixtures/media-job.py"), join(projectDir, "demo-job.py"));
    const provider = join(work, "provider.ts");
    writeDemoProvider(provider, {
      handlerSource: `
        const toolResults = context.messages.filter((m: any) => m.role === "toolResult").length;
        if (toolResults === 0) {
          await emitToolCalls(stream, [
            {
              id: "tc-bg-1", name: "bash",
              arguments: { run_in_background: true, description: "Build workspace packages", command: "python3 demo-job.py build", timeout: 120 },
            },
            {
              id: "tc-bg-2", name: "bash",
              arguments: { run_in_background: true, description: "Run integration checks", command: "python3 demo-job.py build", timeout: 120 },
            },
          ]);
          return;
        }
        await streamText(stream,
          "Started both background jobs. Press \`Alt+J\` or click \`2 shells\` in the footer to inspect live output or stop a job without blocking the conversation."
        );
      `,
    });

    await recordPiSession({
      cols: 114, rows: 26, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1" },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--offline",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/background-tasks/extensions/background-tasks.ts"),
        "-e", provider,
        "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen",
      ],
      readyText: "gpt-5.4-codex",
      outDir: join(REPO_ROOT, "packages/background-tasks/docs"),
      async run(s) {
        await s.hold(350);
        await s.type("Start the workspace build and integration checks in the background.", { chunkSize: 6, delayMs: 55 });
        await s.waitFor("2 shells");
        await s.hold(900);
        // Open background list via Alt+J
        await s.key("\x1bj", 400);
        await s.waitFor("Background");
        await s.hold(1100);
        await s.snap("shell-list", 800);
        // Open details for first shell
        await s.key("\r", 400);
        await s.waitFor("Shell details");
        await s.hold(1200);
        await s.snap("screenshot", 1200);
        // Cancel the selected shell with x
        await s.key("x", 600);
        await s.waitFor("cancelled");
        await s.hold(1100);
        // Close panel back to conversation
        await s.key("\x1b", 350);
        await s.hold(800);
      },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 4. @maxiaochao/pi-codex-edit (shows non-Codex -> editor: edit vs Codex -> editor: apply_patch bottom-left switch!) */
async function recordCodexEdit() {
  const work = mkdtempSync(join(tmpdir(), "media-codex-edit-"));
  const outDir = join(REPO_ROOT, "packages/codex-edit/docs");
  mkdirSync(outDir, { recursive: true });
  try {
    const projectDir = join(work, "service");
    const agentDir = join(work, "agent");
    mkdirSync(join(projectDir, "src"), { recursive: true });
    initNightOwlAgentDir(agentDir);
    writeFileSync(join(projectDir, "src/cache.ts"), [
      "export interface CacheConfig {",
      "  enabled: boolean;",
      "  ttlSeconds: number;",
      "}",
      "",
      "export const defaultCache: CacheConfig = {",
      "  enabled: false,",
      "  ttlSeconds: 300,",
      "};",
      "",
    ].join("\n"));

    // Register BOTH a non-Codex model (claude-sonnet-4-6) and a Codex model (gpt-5.6-codex)
    const provider = join(work, "provider.ts");
    writeFileSync(provider, `
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function mkMsg(model: any, content: any[], stopReason: "stop" | "toolUse"): AssistantMessage {
  return {
    role: "assistant", content, api: model.api, provider: model.provider, model: model.id,
    usage: { input: 14200, output: 160, cacheRead: 12800, cacheWrite: 0, totalTokens: 27160, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason, timestamp: Date.now(),
  };
}

export default function (pi: ExtensionAPI) {
  pi.registerProvider("demo-claude", {
    baseUrl: "http://127.0.0.1:1", apiKey: "demo", api: "anthropic-messages",
    models: [{ id: "claude-sonnet-4-6", name: "claude-sonnet-4-6", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 8192 }],
    streamSimple(model) {
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        const text = "Non-Codex models keep Pi's native \`edit\` tool—check \`editor: edit\` in the bottom-left footer.";
        const partial = mkMsg(model, [{ type: "text", text }], "stop");
        stream.push({ type: "start", partial });
        stream.push({ type: "text_start", contentIndex: 0, partial });
        stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial });
        stream.push({ type: "text_end", contentIndex: 0, content: text, partial });
        stream.push({ type: "done", reason: "stop", message: partial });
      });
      return stream;
    },
  });
  pi.registerProvider("openai-codex", {
    baseUrl: "http://127.0.0.1:1", apiKey: "demo", api: "openai-codex-responses",
    models: [{ id: "gpt-5.6-codex", name: "gpt-5.6-codex", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 8192 }],
    streamSimple(model, context) {
      const stream = createAssistantMessageEventStream();
      (async () => {
        const toolResults = context.messages.filter((m: any) => m.role === "toolResult").length;
        if (toolResults === 0) {
          const patch = [
            "*** Begin Patch",
            "*** Update File: src/cache.ts",
            "@@",
            " export interface CacheConfig {",
            "   enabled: boolean;",
            "   ttlSeconds: number;",
            "+  diagnostics: boolean;",
            " }",
            "@@",
            " export const defaultCache: CacheConfig = {",
            "-  enabled: false,",
            "-  ttlSeconds: 300,",
            "+  enabled: true,",
            "+  ttlSeconds: 3600,",
            "+  diagnostics: true,",
            " };",
            "*** End Patch",
          ].join("\\n");
          const tc = { type: "toolCall", id: "tc-patch-1", name: "apply_patch", arguments: { patch } };
          const partial = mkMsg(model, [tc], "toolUse");
          stream.push({ type: "start", partial });
          stream.push({ type: "toolcall_start", contentIndex: 0, partial });
          stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: tc, partial });
          stream.push({ type: "done", reason: "toolUse", message: partial });
          return;
        }
        const text = "Applied a two-hunk \`apply_patch\` update to \`src/cache.ts\` after preflight validation.";
        const partial = mkMsg(model, [{ type: "text", text }], "stop");
        stream.push({ type: "start", partial });
        stream.push({ type: "text_start", contentIndex: 0, partial });
        stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial });
        stream.push({ type: "text_end", contentIndex: 0, content: text, partial });
        stream.push({ type: "done", reason: "stop", message: partial });
      })();
      return stream;
    },
  });
}
`);

    const rec = await recordPiSession({
      cols: 112, rows: 26, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1" },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--offline",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/codex-edit/extensions/codex-edit.ts"),
        "-e", provider,
        "--model", "demo-claude/claude-sonnet-4-6", "--tui-mode", "fullscreen",
      ],
      readyText: "editor: edit",
      outDir,
      skipEncode: true,
      keepWorkDir: true,
      async run(s) {
        await s.hold(400);
        await s.type("Which editor tool is active on Claude?", { chunkSize: 6, delayMs: 55 });
        await s.waitFor("bottom-left footer");
        await s.snap("non-codex", 200);
        // Switch model via /model to gpt-5.6-codex (second Enter submits after slash completion)
        await s.type("/model gpt-5.6-codex", { chunkSize: 4, delayMs: 65 });
        await s.key("\r", 350);
        await s.waitFor("editor: apply_patch");
        await s.snap("codex-switched", 200);
        await s.type("Enable 1-hour cache TTL and diagnostics in src/cache.ts.", { chunkSize: 6, delayMs: 55 });
        await s.waitFor("preflight validation");
        await s.hold(600);
        await s.key("\x0f", 350);
        await s.waitFor("ttlSeconds: 3600");
        await s.snap("codex-diff", 1200);
      },
    });

    try {
      // Annotate key frames to clearly highlight the bottom-left editor switch!
      const nonCodexAnn = join(work, "non-codex-ann.png");
      const codexSwitchedAnn = join(work, "codex-switched-ann.png");
      const codexDiffAnn = join(work, "codex-diff-ann.png");
      annotateBottomLeft(rec.snapshots.get("non-codex"), nonCodexAnn, {
        badgeText: "Non-Codex model (claude-sonnet-4-6)",
        detailText: "Bottom-left footer stays on Pi's native  editor: edit",
        accent: "#ffcb8b",
        boxWidth: 165,
      });
      annotateBottomLeft(rec.snapshots.get("codex-switched"), codexSwitchedAnn, {
        badgeText: "Switched to Codex model (gpt-5.6-codex)",
        detailText: "Bottom-left footer switches live to  editor: apply_patch",
        accent: "#7fdbca",
        boxWidth: 230,
      });
      annotateBottomLeft(rec.snapshots.get("codex-diff"), codexDiffAnn, {
        badgeText: "Codex model active → editor: apply_patch",
        detailText: "Multi-hunk Codex patch preflighted & applied cleanly",
        accent: "#7fdbca",
        boxWidth: 230,
      });

      // Build video timeline injecting annotated holds right after each transition
      const timeline = [];
      for (const f of rec.frames) {
        timeline.push(f);
        if (f.path === rec.snapshots.get("non-codex")) {
          timeline.push({ path: nonCodexAnn, durationMs: 2200 });
        } else if (f.path === rec.snapshots.get("codex-switched")) {
          timeline.push({ path: codexSwitchedAnn, durationMs: 2200 });
        } else if (f.path === rec.snapshots.get("codex-diff")) {
          timeline.push({ path: codexDiffAnn, durationMs: 2200 });
        }
      }
      copyFileSync(codexDiffAnn, join(outDir, "screenshot.png"));
      await encodeFramesToMp4(timeline, join(outDir, "demo.mp4"));
      encodeFramesToGif(timeline, join(outDir, "demo.gif"));
    } finally {
      try { rmSync(rec.work, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 5. @maxiaochao/pi-scheduler */
async function recordScheduler() {
  const work = mkdtempSync(join(tmpdir(), "media-scheduler-"));
  try {
    const projectDir = join(work, "repo");
    const agentDir = join(work, "agent");
    mkdirSync(projectDir, { recursive: true });
    initNightOwlAgentDir(agentDir);
    const provider = join(work, "provider.ts");
    writeDemoProvider(provider, { handlerSource: `await streamText(stream, "Checked CI: all workflows green.");` });

    await recordPiSession({
      cols: 110, rows: 24, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1" },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--offline",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/scheduler/extensions/scheduler.ts"),
        "-e", provider,
        "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen",
      ],
      readyText: "gpt-5.4-codex",
      outDir: join(REPO_ROOT, "packages/scheduler/docs"),
      async run(s) {
        await s.hold(400);
        await s.type("/schedule add 5m Check CI; report completion or failure.", { chunkSize: 5, delayMs: 55 });
        await s.waitFor("1 active schedule");
        await s.hold(900);
        await s.type("/schedule add 15m Check deployment health.", { chunkSize: 5, delayMs: 55 });
        await s.waitFor("2 active schedules");
        await s.hold(700);
        await s.type("/schedule list", { chunkSize: 4, delayMs: 70 });
        await s.key("\r", 250);
        await s.waitFor("every 15m");
        await s.hold(1200);
        await s.snap("screenshot", 1200);
        await s.type("/schedule cancel schedule-2", { chunkSize: 4, delayMs: 65 });
        await s.key("\r", 250);
        await s.waitFor("1 active schedule");
        await s.hold(1200);
      },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** @maxiaochao/pi-goal: retry a failed check, then the reviewer hands back a check only the user can fix. */
async function recordGoal() {
  const work = mkdtempSync(join(tmpdir(), "media-goal-"));
  try {
    const projectDir = join(work, "greet");
    const agentDir = join(work, "agent");
    mkdirSync(join(projectDir, ".pi/goals/greet"), { recursive: true });
    mkdirSync(join(projectDir, ".pi/goals/docs"), { recursive: true });
    initNightOwlAgentDir(agentDir);
    writeFileSync(join(projectDir, "greet.mjs"), `console.log("Hello");\n`);
    writeFileSync(join(projectDir, ".pi/goals/greet/check.sh"), `out=$(node greet.mjs); [ "$out" = "Hello, Pi!" ] || { echo "expected 'Hello, Pi!', got '$out'"; exit 1; }\n`);
    writeFileSync(join(projectDir, ".pi/goals/greet/goal.md"), [
      "---", 'check: bash "$GOAL_DIR/check.sh"', "publish: forbidden",
      "judge: |", "  - greet.mjs stays a one-line script.", "judge_model: demo/gpt-5.4-codex", "---",
      "## Objective", "Make greet.mjs print `Hello, Pi!`.", "",
      "## Done", "- `node greet.mjs` prints exactly `Hello, Pi!`", "",
      "## Off limits", "Only greet.mjs changes.", "",
      "## Report", "What changed and the check result.", "",
    ].join("\n"));
    writeFileSync(join(projectDir, ".pi/goals/docs/goal.md"), [
      "---", "check: test -f manual.txt", "publish: forbidden",
      "judge: README.md describes the greeting.", "judge_model: demo/gpt-5.4-codex", "---",
      "## Objective", "Document the greeting in README.md.",
      "## Done", "README.md includes the output.",
      "## Off limits", "Only README.md may change.",
      "## Report", "Report any conflict.", "",
    ].join("\n"));
    const git = (args) => execFileSync("git", args, {
      cwd: projectDir, stdio: "ignore",
      env: { ...process.env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" },
    });
    git(["init", "-q", "-b", "main"]);
    git(["add", "-A"]);
    git(["-c", "user.name=Demo", "-c", "user.email=demo@example.com", "commit", "-qm", "init"]);
    const fix = `printf 'console.log("Hello, Pi!");\\n' > greet.mjs`;
    const provider = join(work, "provider.ts");
    writeDemoProvider(provider, { handlerSource: `
        const textOf = (m: any) => typeof m?.content === "string" ? m.content : (m?.content ?? []).map((b: any) => b.type === "text" ? b.text : "").join("\\n");
        const last: any = context.messages.findLast((message: any) => message.role !== "system");
        const everything = context.messages.map(textOf).join("\\n");
        if (textOf(last).startsWith("Goal greet (publish:")) {
          const pass = textOf(last).includes("Exit: 0");
          await emitToolCalls(stream, [{ id: "review-1", name: "goal_verdict", arguments: {
            decision: pass ? "complete" : "continue", summary: pass ? "Greeting verified." : "Fix the greeting.",
            evidence: [pass ? "One line, correct output." : "greet.mjs prints the wrong name."],
          } }]);
        }
        else if (textOf(last).startsWith("Goal docs (publish:")) await emitToolCalls(stream, [{ id: "review-2", name: "goal_verdict", arguments: {
          decision: "blocked", summary: "The check requires manual.txt, but only README.md may change",
          evidence: ["goal.md: check: test -f manual.txt"], next_action: "Point the check in goal.md at README.md, then run /goal resume.",
        } }]);
        else if (textOf(last).startsWith("# Set up a goal")) await streamText(stream, [
          "1. What should the README explain?",
          "2. What check proves it is done?",
          "3. How should the evaluator judge the result?",
          "4. What must stay unchanged?",
          "5. What should I report when done?",
        ].join("\\n"));
        else if (everything.includes("is blocked.")) await streamText(stream, "The reviewer paused the goal: the check in goal.md wants manual.txt. Point it at README.md, then run /goal resume.");
        else if (everything.includes("[Goal: docs]")) await streamText(stream, "Stopping: the check requires manual.txt, but the goal only allows README.md to change.");
        else if (last?.role === "toolResult") await streamText(stream, "Updated greet.mjs to print Hello, Pi!. The check should pass now.");
        else if (everything.includes("is not done")) await emitToolCalls(stream, [{ id: "fix-1", name: "bash", arguments: { command: ${JSON.stringify(fix)} } }]);
        else await streamText(stream, "greet.mjs already prints a greeting, so the goal looks done.");
      ` });

    await recordPiSession({
      cols: 110, rows: 30, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1" },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--offline", "--approve",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/goal/extensions/goal.ts"),
        "-e", provider,
        "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen",
      ],
      readyText: "gpt-5.4-codex",
      outDir: join(REPO_ROOT, "packages/goal/docs"),
      async run(s) {
        await s.hold(400);
        await s.type("/goal start greet", { chunkSize: 3, delayMs: 70 });
        await s.key("\r", 250);
        await s.waitFor("Independent evaluator log:", { timeoutMs: 30_000 });
        await s.hold(1400);
        await s.waitFor("is complete", { timeoutMs: 30_000 });
        await s.waitFor(/greet complete$/m);
        await s.hold(800);
        await s.snap("screenshot", 1600);
        await s.type("/goal Document the greeting", { chunkSize: 3, delayMs: 70 });
        await s.waitFor((screen) => screen.includes("What should the README explain?") && !/greet complete$/m.test(screen));
        await s.hold(1200);
        await s.type("/goal status", { chunkSize: 3, delayMs: 70 });
        await s.key("\r", 250);
        await s.waitFor("Goal greet: complete");
        await s.waitFor("last check: passed");
        await s.hold(1800);
        await s.type("/goal start docs", { chunkSize: 3, delayMs: 70 });
        await s.key("\r", 250);
        await s.waitFor("The reviewer paused the goal");
        const screen = await s.waitFor("docs blocked");
        if (screen.includes("not found") || !screen.includes("only README.md may change")) throw new Error(screen);
        await s.hold(2200);
      },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 7. @maxiaochao/pi-worktree (real Git repo + real /worktree start live session switch!) */
async function recordWorktree() {
  const work = mkdtempSync(join(tmpdir(), "media-worktree-"));
  try {
    const repo = join(work, "demo-repo");
    const agentDir = join(work, "agent");
    mkdirSync(repo, { recursive: true });
    initNightOwlAgentDir(agentDir);
    const git = (args) => execFileSync("git", args, {
      cwd: repo, encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" },
    });
    git(["init", "-q", "-b", "main"]);
    git(["config", "user.email", "demo@example.com"]);
    git(["config", "user.name", "Demo"]);
    writeFileSync(join(repo, ".gitignore"), ".worktrees/\n");
    writeFileSync(join(repo, "README.md"), "# demo-repo\n");
    git(["add", "."]);
    git(["commit", "-qm", "initial"]);

    const provider = join(work, "provider.ts");
    writeDemoProvider(provider, {
      handlerSource: `
        const users = context.messages.filter((m: any) => m.role === "user").length;
        if (users === 1) {
          await streamText(stream, "Agreed — let's isolate the cache-report refactor in its own worktree so \`main\` stays clean. Run \`/worktree start cache-report\` to switch this live session.");
          return;
        }
        await streamText(stream, "Now working inside \`.worktrees/cache-report\` with our entire prior conversation intact. Ready to implement!");
      `,
    });

    const cliDir = join(REPO_ROOT, "packages/worktree/bin");
    await recordPiSession({
      cols: 114, rows: 26, cwd: repo, agentDir,
      env: { PI_OFFLINE: "1", PATH: `${cliDir}:${process.env.PATH}` },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--offline",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/worktree/extensions/worktree.ts"),
        "-e", provider,
        "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen",
      ],
      readyText: "(main)",
      outDir: join(REPO_ROOT, "packages/worktree/docs"),
      async run(s) {
        await s.hold(450);
        await s.type("Let's isolate the cache-report refactor in a worktree.", { chunkSize: 6, delayMs: 55 });
        await s.waitFor("switch this live session.");
        await s.hold(900);
        await s.type("/worktree start cache-report", { chunkSize: 4, delayMs: 65 });
        await s.waitFor("(cache-report)");
        await s.hold(1100);
        await s.type("Great, confirm we kept context in the new worktree.", { chunkSize: 6, delayMs: 55 });
        await s.waitFor("Ready to implement!");
        await s.hold(1300);
        await s.snap("screenshot", 1300);
      },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 8. @maxiaochao/pi-openai-account-pool (isolated temp dir, fake demo credentials only) */
async function recordOpenAiAccountPool() {
  const work = mkdtempSync(join(tmpdir(), "media-pool-"));
  try {
    const projectDir = join(work, "workspace");
    const agentDir = join(work, "agent");
    mkdirSync(projectDir, { recursive: true });
    initNightOwlAgentDir(agentDir);

    // Seed fake isolated demo credentials via production enrollment helpers (deleted after capture)
    const { runEnrollment } = await import(join(REPO_ROOT, "packages/openai-account-pool/src/enrollment.ts"));
    const { setPreferredAccountId, recordFailure } = await import(join(REPO_ROOT, "packages/openai-account-pool/src/availability.ts"));
    const { authPathFor, poolStatePathFor } = await import(join(REPO_ROOT, "packages/openai-account-pool/src/store.ts"));
    const fakeJwt = (email, accountId) => {
      const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
      return `${b64({ alg: "none", typ: "JWT" })}.${b64({
        email,
        "https://api.openai.com/auth": { chatgpt_account_id: accountId },
        "https://api.openai.com/profile": { email },
      })}.demo-sig`;
    };
    const authPath = authPathFor(agentDir);
    const statePath = poolStatePathFor(agentDir);
    const demoCreds = [
      { type: "oauth", access: fakeJwt("alice@example.com", "demo-acct-7f3a"), refresh: "demo-refresh-1", expires: Date.now() + 3_600_000, accountId: "demo-acct-7f3a" },
      { type: "oauth", access: fakeJwt("bob@example.com", "demo-acct-4c91"), refresh: "demo-refresh-2", expires: Date.now() + 3_600_000, accountId: "demo-acct-4c91" },
    ];
    let steps = ["continue", "continue", "end"];
    await runEnrollment({
      authPath, statePath,
      ui: { confirm: async () => steps.shift() ?? "end", login: async () => demoCreds.shift(), notify: () => {} },
    });
    await setPreferredAccountId({ statePath, accountId: "demo-acct-7f3a" });
    await recordFailure({
      statePath,
      account: { id: "demo-acct-7f3a", generation: 1 },
      now: Date.now(),
      classification: { kind: "quota", scope: "account", reason: "usage_limit_reached", serverResetAtMs: Date.now() + 45 * 60_000 },
    });

    const provider = join(work, "provider.ts");
    writeDemoProvider(provider, { handlerSource: `await streamText(stream, "Ready.");` });
    // Keep both account lookups inside the isolated Pi process.
    writeFileSync(provider, `
globalThis.fetch = async (url, init) => {
  const alice = new Headers(init?.headers).get("ChatGPT-Account-Id") === "demo-acct-7f3a";
  if (String(url).startsWith("https://chatgpt.com/backend-api/subscriptions?")) {
    return Response.json({
      plan_type: alice ? "plus" : "pro",
      entitlement: { has_active_subscription: true, expires_at: Date.now() + (alice ? 7 : 25) * 86400000 },
      last_active_subscription: { will_renew: !alice },
    });
  }
  if (String(url).endsWith("/wham/usage")) {
    return Response.json({ rate_limit: {
      allowed: !alice, limit_reached: alice,
      primary_window: { used_percent: alice ? 100 : 20, limit_window_seconds: 18000, reset_at: Math.floor(Date.now() / 1000) + 2700 },
    } });
  }
  throw new Error("Unexpected demo request");
};
`, { flag: "a" });

    await recordPiSession({
      cols: 112, rows: 24, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1" },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--offline",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/openai-account-pool/extensions/openai-account-pool.ts"),
        "-e", provider,
        "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen",
      ],
      readyText: "gpt-5.4-codex",
      outDir: join(REPO_ROOT, "packages/openai-account-pool/docs"),
      async run(s) {
        await s.hold(400);
        await s.type("/codex_pool status", { chunkSize: 4, delayMs: 65 });
        await s.waitFor("不自动续订");
        await s.hold(1300);
        await s.snap("screenshot", 1300);
        await s.type("/codex_pool use 2", { chunkSize: 4, delayMs: 65 });
        await s.waitFor("bob@example.com");
        await s.hold(900);
        await s.type("/codex_pool status", { chunkSize: 4, delayMs: 65 });
        await s.waitFor("bob@example.com");
        await s.hold(1400);
      },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 9. @maxiaochao/pi-claude-cage (real claude-cage extension + real stdio guest service bridge!) */
async function recordClaudeCage() {
  const work = mkdtempSync(join(tmpdir(), "media-cage-"));
  try {
    const projectDir = join(work, "project");
    const agentDir = join(work, "agent");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, "package.json"), JSON.stringify({ name: "cage-demo", version: "1.0.0", scripts: { test: "node --test" } }, null, 2));
    initNightOwlAgentDir(agentDir);

    // Media wrapper around real createGuestService (same stdio protocol as production!)
    const cageStub = join(work, "cage-bridge.mjs");
    const serviceUrl = join(REPO_ROOT, "packages/claude-cage/guest/service.mjs");
    const upUrl = join(REPO_ROOT, "packages/claude-cage/guest/upstream.mjs");
    writeFileSync(cageStub, `#!/usr/bin/env node
import { createGuestService } from ${JSON.stringify(serviceUrl)};
import { upstreamVersion } from ${JSON.stringify(upUrl)};

const revision = upstreamVersion(${JSON.stringify(join(REPO_ROOT, "packages/claude-cage/guest"))});
const ready = { accountId: "4067a4d286ebcffbed0b616d", upstreamRevision: revision };
const modelInfo = {
  id: "claude-sonnet-4-6", provider: "upstream", api: "upstream-api", baseUrl: "process://upstream",
  name: "Claude Sonnet 4.6 (Cage)", input: ["text", "image"], reasoning: true,
  contextWindow: 200_000, maxTokens: 16_000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  promptCache: { short: 300, long: 3600 }, supportsAdaptiveThinking: true,
};
const mkUsage = () => ({ input: 8400, output: 112, cacheRead: 7900, cacheWrite: 0, totalTokens: 16412, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const mkDone = (model, content, reason) => ({ role: "assistant", model: model.id, provider: model.provider, api: model.api, content, stopReason: reason, timestamp: Date.now(), usage: mkUsage(), diagnostics: [{ type: "claude-code.turn-relay", details: { upstreamRequests: 1 } }] });

process.stdout.write("Cage entered the configured VM\\n");
const service = createGuestService({
  async getClaudeStatus() { return { available: true, loggedIn: true, subscription: true, plan: "max" }; },
  async discoverClaudeModels() { return [modelInfo]; },
  modelFromDiscovery(e) { const { supportsAdaptiveThinking: _, ...rest } = e; return rest; },
  async *streamClaudeCode(model, context) {
    const toolResults = context.messages.filter((m) => m.role === "toolResult").length;
    const output = { ...mkDone(model, [], "pending"), stopReason: "pending" };
    yield { type: "start", partial: output };
    if (toolResults === 0) {
      const tc = { type: "toolCall", id: "cage-read-1", name: "read", arguments: { path: "package.json" } };
      output.content.push(tc);
      yield { type: "toolcall_start", contentIndex: 0, partial: output };
      yield { type: "toolcall_end", contentIndex: 0, partial: output, toolCall: tc };
      yield { type: "done", reason: "toolUse", message: mkDone(model, [tc], "toolUse") };
      return;
    }
    const reply = "Read \`package.json\` via host Pi's \`read\` tool over the persistent Cage stdio bridge: package \`cage-demo\` uses \`node --test\`, with 1-hour prompt-cache retention active.";
    const block = { type: "text", text: "" };
    output.content.push(block);
    yield { type: "text_start", contentIndex: 0, partial: output };
    const words = reply.match(/\\S+\\s*/g) || [reply];
    for (let i = 0; i < words.length; i += 3) {
      const delta = words.slice(i, i + 3).join("");
      block.text += delta;
      yield { type: "text_delta", contentIndex: 0, delta, partial: output };
      await new Promise((r) => setTimeout(r, 40));
    }
    yield { type: "text_end", contentIndex: 0, content: reply, partial: output };
    yield { type: "done", reason: "stop", message: mkDone(model, [{ type: "text", text: reply }], "stop") };
  },
  async closeClaudeProcesses() {},
}, { ready });

await service.run(process.stdin, process.stdout);
`);
    chmodSync(cageStub, 0o755);

    const cfgPath = join(work, "cage-config.json");
    writeFileSync(cfgPath, "{}");
    const profile = {
      executable: cageStub,
      config: cfgPath,
      servicePath: "/home/guest/.local/share/pi-claude-cage/service.mjs",
    };
    writeFileSync(join(agentDir, "claude-cage.json"), JSON.stringify(profile));
    const { saveCatalog } = await import(join(REPO_ROOT, "packages/claude-cage/src/profile.ts"));
    saveCatalog(agentDir, profile, [{
      id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 (Cage)",
      input: ["text", "image"], reasoning: true,
      contextWindow: 200_000, maxTokens: 16_000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      promptCache: { long: 3600 },
      compat: { forceAdaptiveThinking: true },
    }], "4067a4d286ebcffbed0b616d");

    const archPath = join(REPO_ROOT, "packages/claude-cage/docs/architecture.png");
    await renderHtmlToPng(claudeCageDiagramHtml(), archPath);

    await recordPiSession({
      cols: 114, rows: 26, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1", PI_CACHE_RETENTION: "long" },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--offline",
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/claude-cage/extensions/claude-cage.ts"),
        "--tools", "read",
        "--model", "claude-cage/claude-sonnet-4-6", "--tui-mode", "fullscreen",
      ],
      readyText: "claude-sonnet-4-6",
      outDir: join(REPO_ROOT, "packages/claude-cage/docs"),
      introSlides: [{ path: archPath, durationMs: 3200 }],
      async run(s) {
        await s.hold(350);
        await s.type("/claude-cage-status", { chunkSize: 4, delayMs: 65 });
        await s.waitFor("subscription max", { timeoutMs: 10_000 }).catch(() => s.hold(900));
        await s.hold(900);
        await s.type("Read package.json on the host and summarize the test script.", { chunkSize: 6, delayMs: 55 });
        await s.waitFor("prompt-cache retention active");
        await s.hold(1300);
        await s.snap("screenshot", 1300);
        await s.key("\x0f", 350);
        await s.hold(1200);
      },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 10. @maxiaochao/pi-cache-export (Real Pi TUI /cache_export --open -> popped-open Tau dashboard -> scroll down & back up) */
async function recordCacheExport() {
  const work = mkdtempSync(join(tmpdir(), "media-cache-export-"));
  const frameDir = join(work, "frames");
  mkdirSync(frameDir, { recursive: true });
  const projectDir = join(work, "project");
  const agentDir = join(work, "agent");
  const openBin = join(work, "open-bin");
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(openBin, { recursive: true });
  initNightOwlAgentDir(agentDir);
  // Stub xdg-open so `--open` records cleanly without popping a desktop window
  writeFileSync(join(openBin, "xdg-open"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(openBin, "xdg-open"), 0o755);

  let piRec;
  try {
    // 1. Seed a real Pi session JSONL with 45 turns (model switch + compactions + miss dip)
    const sessionPath = join(work, "session.jsonl");
    const sessionLines = [
      JSON.stringify({ type: "session", version: 3, id: "media-capture", timestamp: "2026-02-01T00:00:00Z", cwd: projectDir }),
    ];
    let prevId = null;
    for (let i = 1; i <= 45; i++) {
      if (i === 25) {
        const id = `mc-${i}`;
        sessionLines.push(JSON.stringify({ type: "model_change", id, parentId: prevId, timestamp: "2026-02-01T00:24:30Z", provider: "openai", modelId: "gpt-5.2-codex" }));
        prevId = id;
      }
      if (i === 25 || i === 40) {
        const id = `cmp-${i}`;
        sessionLines.push(JSON.stringify({ type: "compaction", id, parentId: prevId, timestamp: `2026-02-01T00:${String(i - 1).padStart(2, "0")}:45Z`, summary: "Compacted earlier context.", firstKeptEntryId: prevId ?? "m-1", tokensBefore: 98000 }));
        prevId = id;
      }
      const id = `m-${i}`;
      sessionLines.push(JSON.stringify({
        type: "message", id, parentId: prevId,
        timestamp: `2026-02-01T00:${String(i).padStart(2, "0")}:00Z`,
        message: {
          role: "assistant", provider: "openai", model: i < 25 ? "gpt-5.1-codex" : "gpt-5.2-codex",
          api: "openai-responses", stopReason: "stop",
          ...(i >= 40 ? { provider: "agy", model: "gemini-4-neon", api: "pi-acp",
            acpTurnUsage: { inputTokens: 2500 + i * 21, cachedReadTokens: 145000 + i * 690,
              cachedWriteTokens: 0, outputTokens: 400 + i * 5, thoughtTokens: 140 + i } } : {}),
          content: [{ type: "text", text: `Completed analysis step ${i}.` }],
          usage: {
            input: 1800 + i * 47,
            cacheRead: i % 7 === 0 ? 2400 : 72000 + i * 610,
            cacheWrite: 0,
            output: 180 + i * 4,
            totalTokens: 74000 + i * 660,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        },
      }));
      prevId = id;
    }
    writeFileSync(sessionPath, sessionLines.join("\n") + "\n");

    const provider = join(work, "provider.ts");
    writeDemoProvider(provider, { handlerSource: `await streamText(stream, "Ready.");` });

    // 2. Phase 1: Real Pi terminal running /cache_export ./reports/cache.html --open
    piRec = await recordPiSession({
      cols: 112, rows: 24, cwd: projectDir, agentDir,
      env: { PI_OFFLINE: "1", PATH: `${openBin}:${process.env.PATH}` },
      piArgs: [
        "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--offline",
        "--session", sessionPath,
        "-e", USER_BOX,
        "-e", join(REPO_ROOT, "packages/cache-export/extensions/cache-export.ts"),
        "-e", provider,
        "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen",
      ],
      readyText: "gpt-5.4-codex",
      skipEncode: true,
      keepWorkDir: true,
      async run(s) {
        await s.hold(400);
        await s.type("/cache_export ./reports/cache.html --open", { chunkSize: 5, delayMs: 60 });
        await s.waitFor("reports/cache.html");
        await s.hold(1100);
      },
    });

    // 3. Phase 2: Open the REAL HTML file just exported by Pi in Chrome, interact, scroll down & back up!
    const htmlPath = join(projectDir, "reports/cache.html");
    if (!existsSync(htmlPath)) throw new Error(`Expected exported dashboard at ${htmlPath}`);

    const cdp = await openChromeCdp("1280,820");
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });
      await cdp.send("Page.navigate", { url: `file://${htmlPath}` });
      for (let i = 0; i < 40; i++) {
        if (await cdp.evalJs(`document.readyState === "complete" && !!document.querySelector(".usage-chart")`)) break;
        await pause(100);
      }
      await pause(300);

      // Full-page high-res screenshot
      const metrics = await cdp.send("Page.getLayoutMetrics");
      const content = metrics.cssContentSize || metrics.contentSize;
      const fullShot = await cdp.send("Page.captureScreenshot", {
        format: "png", fromSurface: true, captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.ceil(content.width), height: Math.ceil(content.height), scale: 1 },
      });
      const outDir = join(REPO_ROOT, "packages/cache-export/docs");
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "screenshot.png"), Buffer.from(fullShot.data, "base64"));

      const browserFrames = [];
      let idx = 0;
      const snap = async (durationMs = 200) => {
        const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
        const p = join(frameDir, `b_${String(idx++).padStart(4, "0")}.png`);
        writeFileSync(p, Buffer.from(shot.data, "base64"));
        browserFrames.push({ path: p, durationMs });
        return p;
      };

      // Popped-open top view -> also saved as crisp 16:9 cover.png
      const coverFrame = await snap(1200);
      copyFileSync(coverFrame, join(outDir, "cover.png"));

      // Switch View to All history
      await cdp.evalJs(`(() => { const s = document.querySelector("[data-context-segment-select]"); s.value = "all"; s.dispatchEvent(new Event("change")); })()`);
      await pause(250);
      await snap(900);

      // Sweep hover tooltips across Prompt input chart
      const rect = await cdp.evalJs(`(() => {
        const c = [...document.querySelectorAll("svg.usage-chart")].find(x => x.getAttribute("aria-label") === "Prompt input by request" && !x.closest(".usage-context-view").hidden);
        const r = c.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      })()`);
      for (const frac of [0.22, 0.48, 0.72, 0.88]) {
        const x = rect.left + rect.width * frac;
        const y = rect.top + rect.height * 0.5;
        await cdp.evalJs(`(() => {
          const c = [...document.querySelectorAll("svg.usage-chart")].find(x => x.getAttribute("aria-label") === "Prompt input by request" && !x.closest(".usage-context-view").hidden);
          c.dispatchEvent(new PointerEvent("pointermove", { clientX: ${x}, clientY: ${y}, bubbles: true }));
        })()`);
        await pause(100);
        await snap(500);
      }

      // Smoothly scroll DOWN through miss analysis, streak analysis, and requests table
      const maxScroll = await cdp.evalJs("Math.max(0, document.documentElement.scrollHeight - window.innerHeight)");
      for (const frac of [0.22, 0.45, 0.70, 0.92, 1.0]) {
        await cdp.evalJs(`window.scrollTo(0, ${Math.round(maxScroll * frac)})`);
        await pause(120);
        await snap(frac === 1.0 ? 1100 : 320);
      }

      // Smoothly scroll BACK UP to top summary & charts
      for (const frac of [0.68, 0.36, 0.0]) {
        await cdp.evalJs(`window.scrollTo(0, ${Math.round(maxScroll * frac)})`);
        await pause(120);
        await snap(frac === 0.0 ? 1100 : 280);
      }

      const combined = [...piRec.frames, ...browserFrames];
      await encodeFramesToMp4(combined, join(outDir, "demo.mp4"), { background: "#011627", width: 1920, height: 1230 });
      encodeFramesToGif(combined, join(outDir, "demo.gif"), 1200);
    } finally {
      cdp.close();
    }
  } finally {
    if (piRec?.work) try { rmSync(piRec.work, { recursive: true, force: true }); } catch { /* ignore */ }
    try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 11. @maxiaochao/pi-herdr-subagents (clean, cropped, zero-leak MP4 & screenshot from real Herdr capture) */
async function recordHerdrClean() {
  const srcWebm = join(REPO_ROOT, "packages/herdr-subagents/docs/demo.webm");
  const outDir = join(REPO_ROOT, "packages/herdr-subagents/docs");
  const work = mkdtempSync(join(tmpdir(), "media-herdr-clean-"));
  const frameDir = join(work, "frames");
  mkdirSync(frameDir, { recursive: true });
  try {
    // Extract only verified clean pi-toolkit frames (skipping any frame where another workspace was focused)
    // and crop strictly to the Herdr workspace panes (excluding OS title bar & left workspace sidebar).
    const manifestJson = execFileSync("python3", ["-c", `
import cv2, json, sys
from pathlib import Path

src, out_dir = sys.argv[1], Path(sys.argv[2])
cap = cv2.VideoCapture(src)
fps = cap.get(cv2.CAP_PROP_FPS) or 10.0
idx = 0
kept = []
hero_idx = 0
best_hero_dist = 1e9
while True:
    ok, f = cap.read()
    if not ok:
        break
    # Verify pi-toolkit workspace row (y=166..182) is active vs top row (y=94..110)
    pi_val = float(f[166:182, 10:180].mean())
    other_val = float(f[94:110, 10:180].mean())
    if pi_val > other_val + 10.0 and idx % 3 == 0:
        crop = f[86:720, 193:1267]
        p = out_dir / f"f_{len(kept):04d}.png"
        cv2.imwrite(str(p), crop)
        t = idx / fps
        if abs(t - 23.4) < best_hero_dist:
            best_hero_dist = abs(t - 23.4)
            hero_idx = len(kept)
        kept.append({"path": str(p), "durationMs": 220, "t": round(t, 2)})
    idx += 1
if kept:
    kept[-1]["durationMs"] = 1400
print(json.dumps({"total": idx, "heroIdx": hero_idx, "frames": kept}))
`, srcWebm, frameDir], { encoding: "utf8" });
    const result = JSON.parse(manifestJson);
    if (!result.frames.length) throw new Error("No clean Herdr frames extracted");
    console.log(`Extracted ${result.frames.length} clean zero-leak Herdr frames from ${result.total} source frames`);
    copyFileSync(result.frames[result.heroIdx].path, join(outDir, "screenshot.png"));
    await encodeFramesToMp4(result.frames, join(outDir, "demo.mp4"), { background: "#1e1e2e" });
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function recordAgyPool() {
  const work = mkdtempSync(join(tmpdir(), "media-agy-"));
  const pkg = join(REPO_ROOT, "packages/agy-account-pool");
  const agentDir = join(work, "agent");
  const provider = join(work, "provider.ts");
  const original = process.env.PI_TEST_BINARY;
  try {
    initNightOwlAgentDir(agentDir);
    writeDemoProvider(provider, { handlerSource: `await streamText(stream, "Ready.");` });
    const wrapper = join(work, "pi-isolated");
    writeFileSync(wrapper, `#!/bin/sh\nexec bash "$ISOLATE" env PI_CODING_AGENT_DIR="$PI_CODING_AGENT_DIR" "$REAL_PI" "$@"\n`, { mode: 0o700 });
    process.env.PI_TEST_BINARY = wrapper;
    await recordPiSession({
      cols: 112, rows: 24, cwd: work, agentDir,
      env: { PI_OFFLINE: "1", ISOLATE: join(pkg, "tests/isolated.sh"), REAL_PI: original || "pi" },
      piArgs: ["-ne", "-ns", "--no-context-files", "--offline", "--no-session", "-e", provider,
        "-e", join(pkg, "extensions/agy-account-pool.ts"), "--model", "demo/gpt-5.4-codex", "--tui-mode", "fullscreen"],
      readyText: "gpt-5.4-codex", outDir: join(pkg, "docs"),
      async run(s) {
        await s.type("/agy_pool status", { chunkSize: 3, delayMs: 80 });
        await s.waitFor("86% remaining");
        await s.snap("screenshot", 1600);
        await s.type("/agy_pool use 2", { chunkSize: 3, delayMs: 80 });
        await s.waitFor("Active: bob@example.com");
        await s.hold(1900);
      },
    });
  } finally {
    if (original === undefined) delete process.env.PI_TEST_BINARY;
    else process.env.PI_TEST_BINARY = original;
    rmSync(work, { recursive: true, force: true });
  }
}

/** @maxiaochao/pi-bot: the real service, Herdr session and partner; only the model is scripted. The sentence goes in the way the phone sends it. */
async function recordPiBot() {
  const home = mkdtempSync(join(tmpdir(), "media-pi-bot-"));
  const agentDir = join(home, ".pi/agent"), repo = join(home, "code/shop-api");
  const bin = join(REPO_ROOT, "packages/pi-bot/bin/pi-bot");
  // Variables of a surrounding Herdr or Pi would redirect the recording into the user's own session.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(HERDR_|PI_)/.test(key)));
  Object.assign(env, { HOME: home, SHELL: "/bin/bash", TERM: "xterm-256color", PI_OFFLINE: "1", LC_ALL: "C.UTF-8" });
  const sh = (file, args, options = {}) => execFileSync(file, args, { env, cwd: home, encoding: "utf8", ...options });
  let service;
  try {
    mkdirSync(repo, { recursive: true });
    initNightOwlAgentDir(agentDir, { defaultProvider: "demo", defaultModel: "gpt-6.3-astra", defaultProjectTrust: "always",
      extensions: [join(home, "provider.ts"), join(REPO_ROOT, "packages/herdr-subagents/extensions/herdr-subagents.ts")] });
    writeFileSync(join(home, ".bashrc"), "PS1='$ '\n");
    writeFileSync(join(home, ".sudo_as_admin_successful"), ""); // no hint about sudo in the picture
    mkdirSync(join(home, ".config/herdr"), { recursive: true });
    writeFileSync(join(home, ".config/herdr/config.toml"), "onboarding = false\n");
    writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Demo\n\temail = demo\n[init]\n\tdefaultBranch = main\n");
    writeFileSync(join(agentDir, "pi-bot.json"), JSON.stringify({ bot: { model: "demo/gpt-6.3-astra", thinking: "off" }, maxPartners: 3 }));
    writeDemoProvider(join(home, "provider.ts"), { modelId: "gpt-6.3-astra", handlerSource: `
        const text = (m) => typeof m.content === "string" ? m.content : m.content.map((part) => part.text ?? "").join("");
        const at = context.messages.findLastIndex((m) => m.role === "user"), last = text(context.messages[at]);
        const turn = context.messages.slice(at + 1).filter((m) => m.role === "assistant").length;
        const call = (name, args) => emitToolCalls(stream, [{ id: name + Date.now(), name, arguments: args }]);
        const report = /任务 #(\\d+)[\\s\\S]*汇报 #(\\d+)/.exec(last);
        if (last.startsWith("优惠券叠加算错了，看下\\n")) return turn ? streamText(stream, "好，在 shop-api 里开始查了。") : call("task_dispatch", { project: "shop-api", name: "fix-coupon", title: "优惠券叠加算错", goal: "满减和折扣同时用时金额不对。找到原因并修复，补上测试，不改接口。" });
        if (report && !turn) await new Promise((r) => setTimeout(r, 5000)); // the partner's terminal closes once its work is accepted
        if (report) return turn ? streamText(stream, "好。") : call("task_judge", { task: Number(report[1]), report: Number(report[2]), verdict: "pass", reason: "符合要求" });
        if (last.startsWith("任务 #")) {
          await new Promise((r) => setTimeout(r, 900));
          return [
            () => call("task_plan", { steps: ["找原因", "改算法", "补测试"], at: 1 }),
            () => call("bash", { command: "sed -i 's/price \\\\* rate - off/(price - off) * rate/' coupon.mjs && echo 'assert.equal(pay(100, 20, 0.5), 40);' >> test.mjs && node test.mjs && git commit -qam '先满减再打折'" }),
            () => call("task_report", { status: "done", headline: "优惠券叠加算对了", summary: "满减和折扣的计算顺序写反了。", points: ["先满减，再打折", "补了一条测试"], verification: "node test.mjs 通过", deviations: "" }),
          ][turn]();
        }
        streamText(stream, "好。");` });
    writeFileSync(join(repo, "coupon.mjs"), "export const pay = (price, off, rate) => price * rate - off;\n");
    writeFileSync(join(repo, "test.mjs"), "import assert from 'node:assert';\nimport { pay } from './coupon.mjs';\n");
    for (const args of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) sh("git", ["-C", repo, ...args]);
    service = spawn(bin, ["serve"], { env, cwd: home, stdio: "inherit" });
    for (let i = 0; !/在运行/.test(await new Promise((r) => setTimeout(r, 300)).then(() => { try { return sh(bin, ["status"], { stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; } })); i++) if (i > 100) throw new Error("pi-bot did not start");
    sh(bin, ["project", "add", repo, "--check", "node test.mjs"]);
    const herdr = (...args) => JSON.parse(sh("herdr", ["--session", "bot", ...args])).result;
    const call = (method, params) => new Promise((resolve, reject) => {
      const socket = connect(join(agentDir, "pi-bot/bot.sock"), () => socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`));
      let reply = "";
      socket.on("data", (data) => { reply += data; if (reply.includes("\n")) { socket.destroy(); resolve(JSON.parse(reply).result); } }).on("error", reject);
    });
    const shell = herdr("workspace", "create", "--cwd", repo, "--label", "shop-api", "--env", `PATH=${dirname(bin)}:${process.env.PATH}`).workspace.workspace_id;
    await recordPiSession({
      cols: 124, rows: 30, cwd: home, agentDir, env: { ...env, HERDR_ENV: "", HERDR_SOCKET_PATH: "", HERDR_PANE_ID: "" },
      command: "env", piArgs: ["-u", "HERDR_ENV", "-u", "HERDR_SOCKET_PATH", "-u", "HERDR_PANE_ID", "-u", "HERDR_WORKSPACE_ID", "-u", "HERDR_TAB_ID", "-u", "PI_CODING_AGENT_DIR", "herdr", "session", "attach", "bot"],
      readyText: "shop-api", outDir: join(REPO_ROOT, "packages/pi-bot/docs"),
      async run(s) {
        await s.hold(900);
        await call("chat.send", { text: "优惠券叠加算错了，看下", key: "demo" });
        for (let partner; !partner; await pause(100)) {
          // The bot makes one workspace for the project, beside the shell of this recording.
          partner = herdr("workspace", "list").workspaces.find((item) => item.workspace_id !== shell);
          if (partner) herdr("workspace", "focus", partner.workspace_id);
        }
        await s.waitFor("已汇报", { timeoutMs: 60_000 });
        await s.snap("screenshot", 1800);
        for (let i = 0; !(await call("bot.overview", {})).waiting.length; i++) { if (i > 100) throw new Error("the task does not wait for a merge"); await pause(200); }
        herdr("workspace", "focus", shell);
        await s.hold(700);
        await s.type("pi-bot status", { chunkSize: 3, delayMs: 80 });
        await s.key("\r", 300);
        await s.waitFor("等你点", { timeoutMs: 20_000 });
        await s.hold(1500);
        await s.type("pi-bot merge 1 && sleep 2 && git log --oneline", { chunkSize: 3, delayMs: 60 });
        await s.key("\r", 300);
        await s.waitFor("先满减再打折", { timeoutMs: 20_000 });
        await s.hold(1800);
      },
    });
  } finally {
    service?.kill("SIGTERM");
    try { sh("herdr", ["--session", "bot", "server", "stop"], { timeout: 10_000 }); } catch { /* it never started */ }
    await pause(800);
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

export const SCENARIOS = {
  "agy-account-pool": recordAgyPool,
  acp: recordAcp,
  "background-tasks": recordBackgroundTasks,
  "codex-edit": recordCodexEdit,
  scheduler: recordScheduler,
  goal: recordGoal,
  worktree: recordWorktree,
  "openai-account-pool": recordOpenAiAccountPool,
  "claude-cage": recordClaudeCage,
  "cache-export": recordCacheExport,
  "herdr-subagents": recordHerdrClean,
  "pi-bot": recordPiBot,
  toolkit: recordToolkit,
};

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const targets = process.argv.slice(2);
  const list = targets.length ? targets : Object.keys(SCENARIOS);
  for (const slug of list) {
    if (!SCENARIOS[slug]) throw new Error(`Unknown scenario: ${slug}`);
    console.log(`\n==> Recording real media: ${slug}`);
    await SCENARIOS[slug]();
  }
  console.log("\nAll requested real media recordings completed.");
}
