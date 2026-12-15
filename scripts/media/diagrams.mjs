#!/usr/bin/env node
/**
 * Render crisp 1280x720 architecture & overview diagrams via headless Chrome
 * for pi-toolkit (root), pi-acp, and pi-claude-cage.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { REPO_ROOT, openChromeCdp, pause } from "./recorder.mjs";

const BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 1280px; height: 720px; overflow: hidden;
  background: radial-gradient(circle at 18% 12%, #0b2942 0%, #011627 65%, #010e1a 100%);
  color: #d6deeb;
  font-family: "Inter", "Noto Sans CJK SC", "DejaVu Sans", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.canvas { width: 1280px; height: 720px; padding: 24px 36px; display: flex; flex-direction: column; justify-content: space-between; }
.header { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #1d3b53; padding-bottom: 12px; gap: 16px; }
.title-group h1 { font-size: 30px; font-weight: 800; letter-spacing: -0.02em; color: #ffffff; display: flex; align-items: center; gap: 10px; }
.title-group p { margin-top: 4px; font-size: 14.5px; color: #8bacc9; }
.pill { display: inline-flex; align-items: center; padding: 4px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 700; letter-spacing: 0.03em; font-family: "DejaVu Sans Mono", monospace; }
.pill-cyan { background: rgba(127, 219, 202, 0.14); color: #7fdbca; border: 1px solid rgba(127, 219, 202, 0.35); }
.pill-blue { background: rgba(130, 170, 255, 0.14); color: #82aaff; border: 1px solid rgba(130, 170, 255, 0.35); }
.pill-amber { background: rgba(255, 203, 139, 0.14); color: #ffcb8b; border: 1px solid rgba(255, 203, 139, 0.35); }
.pill-purple { background: rgba(199, 146, 234, 0.14); color: #c792ea; border: 1px solid rgba(199, 146, 234, 0.35); }
.mono { font-family: "DejaVu Sans Mono", monospace; }
.box { background: rgba(11, 41, 66, 0.55); border: 1px solid #234969; border-radius: 14px; padding: 18px 20px; }
.box-title { font-size: 13px; font-weight: 800; letter-spacing: 0.07em; text-transform: uppercase; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; }
.footer-strip { display: flex; align-items: center; justify-content: space-between; padding-top: 12px; border-top: 1px solid #1d3b53; font-size: 13.5px; color: #7e97b2; }
.code-chip { background: #071e33; border: 1px solid #254e70; color: #7fdbca; padding: 5px 11px; border-radius: 6px; font-family: "DejaVu Sans Mono", monospace; font-size: 12.5px; white-space: nowrap; flex-shrink: 0; }
`;

export function acpDiagramHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
.grid { display: grid; grid-template-columns: 365px 180px 1fr; gap: 16px; align-items: stretch; flex: 1; margin: 14px 0 12px; }
.col { display: flex; flex-direction: column; gap: 9px; }
.item { background: rgba(7, 30, 51, 0.82); border: 1px solid #1f4463; border-radius: 10px; padding: 9px 13px; }
.item strong { display: block; font-size: 14px; color: #f0f6fc; margin-bottom: 2px; }
.item span { display: block; font-size: 12.3px; color: #95b4d1; line-height: 1.35; }
.bridge-col { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 14px; text-align: center; }
.arrow-card { width: 100%; background: rgba(130, 170, 255, 0.1); border: 1px solid rgba(130, 170, 255, 0.45); border-radius: 12px; padding: 14px 10px; }
.arrow-card .big { font-size: 20px; font-weight: 800; color: #82aaff; letter-spacing: 0.04em; }
.arrow-card .sub { font-size: 12px; color: #b7d0ea; margin-top: 4px; line-height: 1.35; }
.arrow-line { font-size: 24px; color: #7fdbca; font-weight: 800; line-height: 1; }
.bottom-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
.mini { background: rgba(7, 30, 51, 0.72); border: 1px solid #1f4463; border-radius: 10px; padding: 11px 14px; }
.mini .k { font-size: 12px; font-weight: 700; color: #7fdbca; text-transform: uppercase; letter-spacing: 0.05em; }
.mini .v { font-size: 13px; color: #d6deeb; margin-top: 4px; line-height: 1.38; }
</style></head><body><div class="canvas">
  <div class="header">
    <div class="title-group">
      <h1>Pi ACP <span class="pill pill-cyan">Not a Model Proxy</span> <span class="pill pill-blue">Inspired by T3 Code ACP</span></h1>
      <p>Pi owns the TUI, editor, and session tree · Antigravity CLI (<code>agy</code>) owns inference, tools, rules, skills, MCP, and context</p>
    </div>
    <span class="code-chip">pi install npm:@maxiaochao/pi-acp</span>
  </div>

  <div class="grid">
    <div class="box col" style="border-color:#2b5c84;">
      <div class="box-title" style="color:#82aaff;"><span>Pi Host (UI &amp; Session)</span><span class="mono">extensions/acp.ts</span></div>
      <div class="item"><strong>Editor, Commands &amp; Session Tree</strong><span>Keeps Pi keybindings, <code>/model</code>, <code>Shift+Tab</code> effort, <code>/fork</code>, and <code>/resume</code>.</span></div>
      <div class="item"><strong>Native Tool-Card Projection</strong><span>Projects ACP read/shell/diff events into Pi cards (<code>Ctrl+O</code>) with <b>zero double execution</b>.</span></div>
      <div class="item"><strong>In-Turn <code>ask_question</code> Dialogs</strong><span>Intercepts AGY pending questions, prompts via Pi UI, and resumes the same visible turn.</span></div>
      <div class="item"><strong>Bounded History Handoff</strong><span>Sends ~32k chars on first turn or branch switch (from <code>pi-antigravity-acp-provider</code>) + <code>session/load</code>.</span></div>
    </div>

    <div class="bridge-col">
      <div class="arrow-line">⇄</div>
      <div class="arrow-card">
        <div class="big">ACP stdio</div>
        <div class="sub">JSON-RPC over one persistent<br><code>agy acp</code> process per runtime</div>
      </div>
      <div class="arrow-line">⇄</div>
      <div class="arrow-card" style="border-color:rgba(199,146,234,0.45);background:rgba(199,146,234,0.1);">
        <div class="big" style="font-size:14px;color:#c792ea;">Loopback MCP</div>
        <div class="sub">Herdr children only:<br>attempt-bound <code>subagent_report</code></div>
      </div>
    </div>

    <div class="box col" style="border-color:#2b756b;">
      <div class="box-title" style="color:#7fdbca;"><span>Antigravity CLI Runtime (Full Agent)</span><span class="mono">agy acp --dangerously-skip-permissions</span></div>
      <div class="item"><strong>1. Model Catalog &amp; Inference</strong><span>Discovers account models via <code>agy models</code>, caches in <code>models-store.json</code>, refreshes in background.</span></div>
      <div class="item"><strong>2. AGY-Owned Tools &amp; Execution</strong><span>AGY runs its own file, search, and shell tools directly—Pi never forwards Pi system prompts or Pi tools.</span></div>
      <div class="item"><strong>3. AGY Context, Skills, Rules &amp; MCP</strong><span>AGY manages compaction &amp; context (<code>usage_update.used</code>) plus workspace rules, skills, and MCP servers.</span></div>
      <div class="item"><strong>4. Local Session Checkpoints</strong><span><code>acp-sessions/</code> stores session IDs &amp; fingerprints only—invalidated before prompting to avoid silent replays.</span></div>
    </div>
  </div>

  <div class="bottom-row">
    <div class="mini"><div class="k">Why Not a Model Proxy?</div><div class="v">You get AGY's native agent loop, tools, and customizations while staying inside Pi's fast terminal UI.</div></div>
    <div class="mini"><div class="k">Design Lineage</div><div class="v">T3 Code ACP adapter pattern + <code>pi-antigravity-acp-provider</code> history handoff &amp; checkpointing.</div></div>
    <div class="mini"><div class="k">Trust Boundary</div><div class="v">Always launches with <code>--dangerously-skip-permissions</code>; use only in trusted workspaces.</div></div>
  </div>
</div></body></html>`;
}

export function claudeCageDiagramHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
.grid { display: grid; grid-template-columns: 1fr 195px 1fr; gap: 16px; align-items: stretch; flex: 1; margin: 20px 0 14px; }
.col { display: flex; flex-direction: column; gap: 11px; }
.item { background: rgba(7, 30, 51, 0.82); border: 1px solid #1f4463; border-radius: 10px; padding: 11px 14px; }
.item strong { display: block; font-size: 14.5px; color: #f0f6fc; margin-bottom: 3px; }
.item span { display: block; font-size: 12.6px; color: #95b4d1; line-height: 1.38; }
.pipe-col { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 12px; text-align: center; }
.pipe { width: 100%; background: rgba(127, 219, 202, 0.1); border: 1px solid rgba(127, 219, 202, 0.45); border-radius: 12px; padding: 13px 10px; }
.pipe .h { font-size: 15px; font-weight: 800; color: #7fdbca; }
.pipe .s { font-size: 12px; color: #c3d9ee; margin-top: 4px; line-height: 1.35; }
.loop-banner { background: linear-gradient(90deg, rgba(130,170,255,0.14), rgba(127,219,202,0.14), rgba(255,203,139,0.14)); border: 1px solid #2c5b82; border-radius: 10px; padding: 11px 18px; display: flex; align-items: center; justify-content: space-between; font-size: 13.5px; color: #eef5fc; }
.loop-banner b { color: #ffcb8b; }
</style></head><body><div class="canvas">
  <div class="header">
    <div class="title-group">
      <h1>Pi Claude Cage <span class="pill pill-purple">pi-claude-code + Linux Cage</span> <span class="pill pill-amber">Host-Equivalent Experience</span></h1>
      <p>Run official Claude Code inside a Linux Cage VM while executing 100% of tools, builds, and edits natively on your host Pi</p>
    </div>
    <span class="code-chip">pi install npm:@maxiaochao/pi-claude-cage</span>
  </div>

  <div class="grid">
    <div class="box col" style="border-color:#2b5c84;">
      <div class="box-title" style="color:#82aaff;"><span>Host Machine (Native Pi Experience)</span><span class="mono">No host Claude CLI</span></div>
      <div class="item"><strong>1. Full Host Pi Runtime &amp; Tools</strong><span><code>read</code>, <code>edit</code>, <code>bash</code>, compilers, Git, and project files all run natively on the host—zero file sync needed.</span></div>
      <div class="item"><strong>2. <code>@maxiaochao/pi-claude-cage</code> Provider</strong><span>Sends full transcript once, then incremental appends; streams thinking deltas &amp; tool calls into Pi TUI.</span></div>
      <div class="item"><strong>3. Preemptible 1h Prompt-Cache Warming</strong><span><code>PI_CACHE_RETENTION=long</code> enables verified <code>long: 3600</code> tier; user turns instantly preempt warming.</span></div>
      <div class="item"><strong>4. Zero Daemon / Zero LAN Port</strong><span>Each Pi runtime lazily owns one <code>cage run</code> stdio child; closes cleanly on <code>/reload</code> or exit.</span></div>
    </div>

    <div class="pipe-col">
      <div style="font-size:12px;font-weight:700;color:#82aaff;">Tool Results &amp; Prompts →</div>
      <div class="pipe">
        <div class="h">Persistent stdio</div>
        <div class="s">Framed NDJSON (≤ 256 MiB)<br><code>cage run --claude-account auto</code><br>Backpressure-sliced</div>
      </div>
      <div style="font-size:12px;font-weight:700;color:#ffcb8b;">← Tool Calls &amp; Stream Deltas</div>
      <div class="pipe" style="border-color:rgba(255,203,139,0.45);background:rgba(255,203,139,0.08);">
        <div class="h" style="color:#ffcb8b;font-size:13.5px;">Account Isolation</div>
        <div class="s">Workbench pool locks one account per connection; host holds zero Claude creds</div>
      </div>
    </div>

    <div class="box col" style="border-color:#6d4b94;">
      <div class="box-title" style="color:#c792ea;"><span>Linux Cage VM Guest (Model Runtime)</span><span class="mono">service.mjs --stdio</span></div>
      <div class="item"><strong>1. Pinned <code>pi-claude-code</code> Adapter</strong><span>Handles transcript conversion, billing/relay checks, and 4-breakpoint 1h cache markers (plus PR #35 fix).</span></div>
      <div class="item"><strong>2. Official Claude Code CLI</strong><span>Runs real <code>claude</code> under the account's <code>CLAUDE_CONFIG_DIR</code> (preserving <code>ANTHROPIC_BASE_URL</code>).</span></div>
      <div class="item"><strong>3. Loopback Model Relay → Anthropic</strong><span>Intercepts tool calls &amp; streams assistant tokens back over stdio so tool execution stays on the host.</span></div>
      <div class="item"><strong>4. Strict Version Handshake</strong><span><code>/claude-cage-setup</code> deploys pinned adapter + patches; protocol/revision drift fails closed.</span></div>
    </div>
  </div>

  <div class="loop-banner">
    <span><b>How it feels like native host Pi:</b> Host Pi prompts → Guest Claude Code reasons → Tool call bounces to Host Pi → Host executes locally → Result appends back seamlessly</span>
    <span class="mono" style="color:#7fdbca;">PI_CACHE_RETENTION=long</span>
  </div>
</div></body></html>`;
}

export function toolkitOverviewHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
.cols { display: grid; grid-template-columns: 1.42fr 1fr 0.95fr; gap: 15px; flex: 1; margin: 12px 0 10px; }
.panel { display: flex; flex-direction: column; gap: 7px; padding: 13px 15px; }
.card { background: rgba(7, 30, 51, 0.85); border: 1px solid #1f4463; border-radius: 9px; padding: 7.5px 11px; }
.card-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 2px; gap: 6px; }
.card-head strong { font-size: 13.8px; color: #ffffff; }
.card-head code { font-family: "DejaVu Sans Mono", monospace; font-size: 11px; color: #7fdbca; background: #061829; padding: 2px 6px; border-radius: 5px; white-space: nowrap; }
.card p { font-size: 11.8px; color: #96b4d1; line-height: 1.3; }
.skills-bar { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.sk { font-family: "DejaVu Sans Mono", monospace; font-size: 11px; color: #c792ea; background: rgba(199,146,234,0.12); border: 1px solid rgba(199,146,234,0.3); padding: 2px 7px; border-radius: 5px; }
</style></head><body><div class="canvas">
  <div class="header">
    <div class="title-group">
      <h1>pi-toolkit <span class="pill pill-cyan">All-in-One Pi Distribution</span> <span class="pill pill-blue">Pi 1.3+</span></h1>
      <p>One install enables 6 bundled packages, toolkit-only workflow extensions, Night Owl theme, and 7 skills—plus 3 optional companions</p>
    </div>
    <span class="code-chip">$ pi install npm:@maxiaochao/pi-toolkit</span>
  </div>

  <div class="cols">
    <div class="box panel" style="border-color:#2b756b;">
      <div class="box-title" style="color:#7fdbca;"><span>6 Bundled Packages (Enabled by Default)</span><span class="mono">Included</span></div>
      <div class="card"><div class="card-head"><strong>Herdr Subagents</strong><code>herdr_subagents</code></div><p>Dispatch serial or parallel Pi subagent batches in live, clickable Herdr panes with Personas &amp; durable history.</p></div>
      <div class="card"><div class="card-head"><strong>Background Tasks</strong><code>Alt+J · 1 shell</code></div><p>Non-blocking local shells with completion wakes, bounded logs, idle cache warming, and an inline TUI inspector.</p></div>
      <div class="card"><div class="card-head"><strong>Codex Edit</strong><code>apply_patch</code></div><p>Routes GPT/Codex models to Codex <code>apply_patch</code> while keeping Pi's native <code>edit</code> for all other models.</p></div>
      <div class="card"><div class="card-head"><strong>Cache Export</strong><code>/cache_export</code></div><p>Exports a self-contained Tau-style HTML dashboard for prompt-cache hit rates, misses, and context segments.</p></div>
      <div class="card"><div class="card-head"><strong>Worktree</strong><code>/worktree start</code></div><p>Git worktree CLI + live session-switching extension that forks your active Pi conversation into an isolated branch.</p></div>
      <div class="card"><div class="card-head"><strong>Scheduler</strong><code>/schedule</code></div><p>Session-scoped recurring follow-up prompts at safe turn boundaries with a live widget above the editor.</p></div>
    </div>

    <div class="box panel" style="border-color:#2b5c84;">
      <div class="box-title" style="color:#82aaff;"><span>Toolkit-Only Built-ins</span><span class="mono">Root Only</span></div>
      <div class="card"><div class="card-head"><strong><code>/btw</code> Side Chat</strong><code>read-only</code></div><p>Ask side questions sharing the main context &amp; prompt cache without polluting main conversation history.</p></div>
      <div class="card"><div class="card-head"><strong>OpenAI 12h Prompt Cache</strong><code>PI_CACHE_RETENTION=long</code></div><p>Upgrades GPT-6 OpenAI Responses payloads from 30m to 12h cache TTL automatically.</p></div>
      <div class="card"><div class="card-head"><strong>Night Owl Theme &amp; Prompt Box</strong><code>nightowl</code></div><p>Default Night Owl dark palette plus bordered user-message framing with Markdown wrapping.</p></div>
      <div class="card"><div class="card-head"><strong>Global Rules &amp; 7 Skills</strong><code>postinstall</code></div>
        <p>Syncs global <code>AGENTS.md</code> (and AGY <code>rules.json</code>) and bundles 7 workflow skills:</p>
        <div class="skills-bar"><span class="sk">code-review</span><span class="sk">web-browser</span><span class="sk">herdr</span><span class="sk">tapd</span><span class="sk">instruction-audit</span><span class="sk">anti-slop-comments</span><span class="sk">prune-redundant-logic</span></div>
      </div>
    </div>

    <div class="box panel" style="border-color:#6d4b94;">
      <div class="box-title" style="color:#c792ea;"><span>3 Optional Companions</span><span class="mono">Standalone</span></div>
      <div class="card"><div class="card-head"><strong>Pi ACP</strong><code>agy</code></div><p>Run official Antigravity CLI over ACP with native Pi tool cards, <code>ask_question</code> dialogs, and Herdr reporting.</p></div>
      <div class="card"><div class="card-head"><strong>Claude Cage</strong><code>Linux Cage VM</code></div><p>Bridge guest Claude Code over persistent stdio with full host Pi tools and preemptible 1h cache warming.</p></div>
      <div class="card"><div class="card-head"><strong>OpenAI Account Pool</strong><code>/codex_pool</code></div><p>Pool multiple ChatGPT Plus/Pro OAuth accounts behind <code>openai-codex</code> with automatic quota failover.</p></div>
      <div class="card" style="margin-top:auto;border-style:dashed;border-color:#4b3d66;background:rgba(199,146,234,0.06);"><p style="color:#c9b8e8;">Optional companions are <b>not</b> bundled in the root tarball—install any of them freely alongside <code>@maxiaochao/pi-toolkit</code>.</p></div>
    </div>
  </div>

  <div class="footer-strip">
    <span>Each bundled package is also published standalone on npm &amp; <code>pi.dev/packages</code></span>
    <span class="mono">github.com/chaochaoxiaochao/pi-toolkit</span>
  </div>
</div></body></html>`;
}

export async function renderHtmlToPng(html, outPng, width = 1280, height = 720, deviceScaleFactor = 2) {
  const work = mkdtempSync(join(tmpdir(), "pi-diagram-"));
  const htmlPath = join(work, "diagram.html");
  writeFileSync(htmlPath, html);
  const cdp = await openChromeCdp(`${width},${height}`);
  try {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
    await cdp.send("Page.navigate", { url: `file://${htmlPath}` });
    await pause(250);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    mkdirSync(dirname(outPng), { recursive: true });
    writeFileSync(outPng, Buffer.from(shot.data, "base64"));
    console.log(`Rendered diagram ${outPng} (${width * deviceScaleFactor}x${height * deviceScaleFactor})`);
  } finally {
    cdp.close();
    try { rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export async function renderAllDiagrams() {
  await renderHtmlToPng(toolkitOverviewHtml(), join(REPO_ROOT, "docs/screenshot.png"));
  await renderHtmlToPng(acpDiagramHtml(), join(REPO_ROOT, "packages/acp/docs/architecture.png"));
  await renderHtmlToPng(claudeCageDiagramHtml(), join(REPO_ROOT, "packages/claude-cage/docs/architecture.png"));
}

if (process.argv[1] && process.argv[1].endsWith("diagrams.mjs")) {
  await renderAllDiagrams();
}
