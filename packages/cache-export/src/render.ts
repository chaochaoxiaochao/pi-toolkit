// tau-style usage/cache dashboard renderer.
// Logic ported from huggingface/tau src/tau_coding/session_usage.py (render_usage_dashboard),
// interactivity/styles auto-extracted into ./tau-assets.ts.

import { USAGE_STYLES, USAGE_SCRIPT } from "./tau-assets.ts";

// ---------------------------------------------------------------------------
// Data aggregation from pi session entries
// ---------------------------------------------------------------------------

function hhmmss(ts) {
  const iso = ts ?? "";
  if (iso === "") return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  // render in the machine's local timezone (Asia/Shanghai here -> Beijing time)
  return d.toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function tzLabel() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
  const offMin = -new Date().getTimezoneOffset();
  const sign = offMin >= 0 ? "+" : "-";
  const abs = Math.abs(offMin);
  const off = `${sign}${String(Math.trunc(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${tz} (UTC${off})`;
}

function timeMs(value) {
  const result = typeof value === "number" ? value : typeof value === "string" && value ? Date.parse(value) : NaN;
  return Number.isFinite(result) ? result : null;
}

// AGY's acpTurnUsage: inputTokens excludes cached tokens; cached read/write are separate and
// outputTokens already includes thoughtTokens, so thoughts are reported as reasoning, never added.
function acpTurnUsage(raw) {
  const count = (v) => Number.isSafeInteger(v) && v >= 0;
  if (!raw || !count(raw.inputTokens) || !count(raw.outputTokens) || !count(raw.cachedReadTokens) || !count(raw.cachedWriteTokens)) return null;
  return { input: raw.inputTokens, output: raw.outputTokens, cacheRead: raw.cachedReadTokens, cacheWrite: raw.cachedWriteTokens,
    reasoning: count(raw.thoughtTokens) ? raw.thoughtTokens : undefined };
}

export function parseEntries(entries) {
  const requests = [];
  const events = [];
  const toolCounts = {};
  let compactions = 0;
  let skippedAcpTurns = 0;
  let prevKey = null;
  const auxiliary = [];
  const warmTimesByKey = new Map();
  let observedPolicy;
  let gapTools = []; // tool results accumulated since the previous request

  const addEvent = (num, kind, label, ts) =>
    events.push({ requestNumber: num, timestamp: hhmmss(ts), kind, label });

  for (const e of entries || []) {
    const t = e?.type;
    const ts = e?.timestamp;
    if (t === "custom" && e.customType === "cache-export-request") {
      observedPolicy = e.data;
      continue;
    }
    if (t === "usage" || ((t === "compaction" || t === "branch_summary") && e.usage)) {
      const kind = t === "usage" ? e.kind : t;
      auxiliary.push({ kind, timestamp: hhmmss(ts), beforeRequest: requests.length + 1,
        provider: e.provider ?? "Unknown", model: e.model ?? "Unknown", usage: e.usage ?? {} });
      if (kind === "cache_warm" && ((e.usage?.cacheRead ?? 0) + (e.usage?.cacheWrite ?? 0)) > 0) {
        const warmAt = timeMs(ts);
        if (warmAt !== null) {
          const key = `${e.provider}/${e.model}`;
          const times = warmTimesByKey.get(key) ?? [];
          times.push(warmAt);
          warmTimesByKey.set(key, times);
        }
      }
      if (t === "usage") continue;
    }
    if (t === "context_edit" || t === "branch_summary") {
      addEvent(requests.length + 1, "context", t === "context_edit" ? "Context edit" : "Branch summary", ts);
      warmTimesByKey.clear();
      continue;
    }
    if (t === "compaction") {
      warmTimesByKey.clear();
      compactions += 1;
      addEvent(requests.length + 1, "compaction", "Compaction", ts);
      continue;
    }
    if (t === "model_change") {
      const mid = e.modelId || e.model || "?";
      const prov = e.provider ? `${e.provider}/` : "";
      addEvent(requests.length + 1, "model", `Model changed to ${prov}${mid}`, ts);
      continue;
    }
    if (t === "thinking_level_change") {
      const lvl = e.thinkingLevel || e.level || "off";
      addEvent(requests.length + 1, "thinking", `Thinking changed to ${lvl}`, ts);
      continue;
    }
    if (t !== "message") continue;
    const m = e.message;
    if (!m || m.role !== "assistant") {
      if (m && m.role === "toolResult") {
        let chars = 0;
        for (const blk of m.content || []) {
          if (blk && typeof blk === "object" && typeof blk.text === "string") chars += blk.text.length;
        }
        gapTools.push({ tool: m.toolName || "?", chars });
      }
      continue;
    }

    // pi stores tool calls inside assistant content blocks
    const calledTools = [];
    for (const blk of m.content || []) {
      if (blk && typeof blk === "object" && blk.type === "toolCall") {
        const name = blk.tool || blk.name || "?";
        toolCounts[name] = (toolCounts[name] || 0) + 1;
        calledTools.push(name);
      }
    }

    // pi-acp reports usage.input as a context snapshot, not usage. Only its acpTurnUsage is an AGY
    // whole-turn sum over every model call; without it the turn has no usable usage.
    const turn = m.api === "pi-acp" ? acpTurnUsage(m.acpTurnUsage) : null;
    if (m.api === "pi-acp" && !turn) {
      skippedAcpTurns += 1;
      continue;
    }
    const u = turn ? { ...m.usage, ...turn } : m.usage;
    if (!u) continue;
    const fresh = u.input || 0;
    const cached = u.cacheRead || 0;
    const cacheWrite = u.cacheWrite || 0;
    const output = u.output || 0;
    if (fresh + cached + cacheWrite + output === 0) continue;

    const num = requests.length + 1;
    const provider = m.provider || "?";
    const requestedModel = m.model || "?";
    const model = m.responseModel || requestedModel;
    const api = m.api || "";
    const key = `${provider}/${model}`;
    const actualModelLabel = `Model changed to ${provider}/${model}`;
    if (prevKey !== null && key !== prevKey) {
      const existingModelEvent = events.findLast((event) => event.requestNumber === num && event.kind === "model");
      if (existingModelEvent) existingModelEvent.label = actualModelLabel;
      else addEvent(num, "model", actualModelLabel, ts);
    }
    prevKey = key;

    const startMs = timeMs(m.timestamp);
    const durationMs = Number.isFinite(m.durationMs) && m.durationMs >= 0 ? m.durationMs : null;
    const previous = requests.at(-1);
    const startGapMs = startMs !== null && previous?.startMs !== null && previous?.startMs !== undefined
      ? startMs - previous.startMs : null;
    const idleMs = startMs !== null && previous?.endMs !== null && previous?.endMs !== undefined
      ? Math.max(0, startMs - previous.endMs) : null;
    const policy = observedPolicy?.messageTimestamp === m.timestamp && observedPolicy?.provider === provider && observedPolicy?.model === requestedModel && observedPolicy?.api === api
      ? observedPolicy.policy : null;
    observedPolicy = undefined;
    const references = new Set((Array.isArray(policy?.explicitTtlsSeconds) ? policy.explicitTtlsSeconds : [])
      .filter((seconds) => Number.isFinite(seconds) && seconds > 0));
    // A reported one-hour write is a policy reference, not a server expiry time.
    // Never propagate a guessed expiry or downgrade historical hits to five minutes.
    if (u.cacheWrite1h > 0) references.add(3600);
    const mixedWrites = u.cacheWrite1h > 0 && u.cacheWrite > u.cacheWrite1h;
    const policyReferenceSeconds = !mixedWrites && policy?.hasUnknownTtl !== true && references.size === 1
      ? [...references][0] : null;
    const warmTimes = warmTimesByKey.get(key) ?? [];
    let lastWarmAt = null;
    for (const warmAt of warmTimes) {
      if ((startMs === null || warmAt <= startMs) && (lastWarmAt === null || warmAt > lastWarmAt)) {
        lastWarmAt = warmAt;
      }
    }

    const cost = u.cost && typeof u.cost.total === "number" ? u.cost.total : null;
    requests.push({
      number: num,
      isoTs: String(ts || ""),
      timestamp: hhmmss(startMs) || "Unknown",
      startMs, durationMs, startGapMs, idleMs,
      endMs: startMs !== null && durationMs !== null ? startMs + durationMs : null,
      lastWarmAt,
      policy, policyReferenceSeconds,
      provider,
      model,
      api,
      responseProvider: null,
      fresh,
      cached,
      cacheWrite,
      cacheWrite1h: u.cacheWrite1h || 0,
      output,
      reasoning: Number.isFinite(u.reasoning) ? u.reasoning : null,
      scope: turn ? "turn" : "request",
      stopReason: m.stopReason || "",
      estimatedCost: cost,
      gapTools,
      calledTools,
      prevOutput: requests.length ? requests[requests.length - 1].output : 0,
    });
    gapTools = [];
  }

  const toolCalls = Object.entries(toolCounts).sort((a, b) => b[1] - a[1]);
  return { requests, events, toolCalls, compactions, auxiliary, skippedAcpTurns };
}

// ---------------------------------------------------------------------------
// Helpers (ported from session_usage.py)
// ---------------------------------------------------------------------------

function esc(s, quote = false) {
  let out = String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  if (quote) out = out.replaceAll('"', "&quot;");
  return out;
}

const SERIES_COLORS = {
  // [dark, light] - derived from tau's built-in themes
  cached: ["#a7f3f0", "#0f766e"],
  "cache writes": ["#9cffb1", "#166534"],
  fresh: ["#ff4f4f", "#b91c1c"],
  request: ["#ff4f4f", "#b91c1c"],
  "segment cumulative": ["#93c5fd", "#2563eb"],
  output: ["#c084fc", "#9333ea"],
  reasoning: ["#9cffb1", "#166534"],
  event: ["#a7f3f0", "#0f766e"],
};
const seriesColor = (name) => SERIES_COLORS[name] || ["#93c5fd", "#2563eb"];

function compactNumber(v) {
  if (v >= 1e6) return (v / 1e6).toFixed(1) + "m";
  if (v >= 1e3) return (v / 1e3).toFixed(0) + "k";
  return v.toFixed(0);
}

function fmtCost(v) {
  if (v === null || v === undefined) return "$N/A";
  if (v > 0 && v < 0.01) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

const fmtInt = (n) => n.toLocaleString("en-US");
const fmtPct1 = (x) => (x * 100).toFixed(1) + "%";
const fmtDuration = (ms) => Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : "Unknown";

function policyLabel(request) {
  const reference = request.policyReferenceSeconds;
  const model = request.policy?.modelReference;
  const modelText = model && Object.keys(model).length
    ? `; model reference ${Object.entries(model).map(([tier, seconds]) => `${tier}=${seconds}s`).join(", ")}` : "";
  const retention = request.policy?.retention ? `; observed retention=${request.policy.retention}` : "";
  return `${Number.isFinite(reference) ? `${reference}s recorded reference` : "Unknown"}${retention}${modelText}; server expiry Unknown`;
}

function renderAuxiliaryUsage(auxiliary = []) {
  const count = (value) => Number.isFinite(value) ? fmtInt(value) : "Unknown";
  const rows = auxiliary.map((entry) => `<tr><td>${esc(entry.kind)}</td><td>${esc(entry.timestamp)}</td>` +
    `<td>${esc(entry.provider)}</td><td>${esc(entry.model)}</td>` +
    ["input", "cacheRead", "cacheWrite", "output"].map((field) => `<td>${count(entry.usage[field])}</td>`).join("") + "</tr>").join("");
  return `<div class="usage-panel"><h2>Auxiliary usage (whole branch)</h2>` +
    `<p class="usage-note">Completed usage records only: cache warming, compaction and other auxiliary calls. Excluded from main-request charts and totals. A completed warm call is not proof that the next main prefix will hit. Planned warming is not counted.</p>` +
    `<div class="usage-table-wrap"><table><thead><tr><th>Kind</th><th>Recorded completion</th><th>Provider</th><th>Model</th><th>Fresh</th><th>Cached</th><th>Written</th><th>Output</th></tr></thead>` +
    `<tbody>${rows || '<tr><td colspan="8">No auxiliary usage recorded.</td></tr>'}</tbody></table></div></div>`;
}

// ---------------------------------------------------------------------------
// _line_chart port
// ---------------------------------------------------------------------------

function lineChart(title, series, opts = {}) {
  const { yMax = null, percent = false, timestamps = null, events = [], breakBefore = [], requestNumbers = null } = opts;
  const width = 900, height = 330, left = 68, right = 20, top = 42, bottom = 52;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const count = Math.max(0, ...series.map(([, v]) => v.length));
  const observedMax = Math.max(0, ...series.flatMap(([, values]) => values.filter(Number.isFinite)));
  const breaks = new Set(breakBefore);
  let maximum = yMax || Math.max(observedMax, 1);
  if (!percent) {
    const magnitude = 10 ** Math.max(0, String(Math.trunc(maximum)).length - 1);
    maximum = Math.ceil(maximum / magnitude) * magnitude;
  }

  const point = (index, value) => [
    left + (index / Math.max(count - 1, 1)) * plotWidth,
    top + plotHeight - (value / maximum) * plotHeight,
  ];

  const tsAttr = timestamps ? ` data-timestamps="${esc(timestamps.join("|"), true)}"` : "";
  // Global per-request numbers (same length as the series) so a small page
  // script can rewrite tau's relative "Request N" tooltip line to the global
  // number inside segment views (tau hardcodes index + 1).
  const reqAttr = requestNumbers ? ` data-requestnumbers="${esc(requestNumbers.join("|"), true)}"` : "";
  const parts = [
    `<svg class="usage-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title, true)}" data-left="${left}" data-right="${right}" data-count="${count}"${tsAttr}${reqAttr}>`,
    `<text class="chart-title" x="${left}" y="24">${esc(title)}</text>`,
  ];
  for (let tick = 0; tick < 6; tick++) {
    const value = (maximum * tick) / 5;
    const y = top + plotHeight - (tick * plotHeight) / 5;
    const label = percent ? `${(value * 100).toFixed(0)}%` : compactNumber(value);
    parts.push(
      `<line class="grid" x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}"/>` +
        `<text class="tick" x="${left - 9}" y="${(y + 4).toFixed(1)}" text-anchor="end">${label}</text>`,
    );
  }
  for (let index = 0; index < count; index++) {
    if (count <= 20 || index % Math.max(1, Math.trunc(count / 12)) === 0 || index === count - 1) {
      const [x] = point(index, 0);
      parts.push(`<text class="tick" x="${x.toFixed(1)}" y="${height - 22}" text-anchor="middle">${requestNumbers?.[index] ?? index + 1}</text>`);
    }
  }
  parts.push(
    `<line class="hover-line" x1="${left}" y1="${top}" x2="${left}" y2="${top + plotHeight}" visibility="hidden"/>`,
  );
  const [evDark, evLight] = seriesColor("event");
  events
    .filter((event) => event.requestNumber >= 1 && event.requestNumber <= count)
    .forEach((event, eventIndex) => {
      const [x] = point(Math.max(0, Math.min(count - 1, event.requestNumber - 1)), 0);
      const markerY = top + 7 + (eventIndex % 3) * 9;
      // data-request stays RELATIVE (tau's tooltip matches index + 1); the human
      // description shows the GLOBAL request number (chartEvents keeps it).
      const shown = event.globalRequestNumber ?? event.requestNumber;
      const description = `${event.label} before request ${shown} at ${event.timestamp}`;
      parts.push(
        `<g class="usage-event usage-event-${esc(event.kind, true)}" data-request="${event.requestNumber}" ` +
          `data-event-info="${esc(description, true)}" role="img" aria-label="${esc(description, true)}">` +
          `<title>${esc(description)}</title>` +
          `<line class="event-line" data-dark="${evDark}" data-light="${evLight}" x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${top + plotHeight}" stroke="${evDark}"/>` +
          `<circle class="event-marker" data-dark="${evDark}" data-light="${evLight}" cx="${x.toFixed(1)}" cy="${markerY.toFixed(1)}" r="4" fill="${evDark}"/></g>`,
      );
    });
  series.forEach(([name, values], seriesIndex) => {
    const [dark, light] = seriesColor(name);
    const runs = [];
    let run = [];
    values.forEach((value, i) => {
      if (breaks.has(i) || !Number.isFinite(value)) {
        if (run.length) runs.push(run);
        run = [];
      }
      if (Number.isFinite(value)) run.push(point(i, value).map((c) => c.toFixed(1)).join(","));
    });
    if (run.length) runs.push(run);
    const broken = runs.map((points) =>
      `<polyline class="series-line" data-dark="${dark}" data-light="${light}" points="${points.join(" ")}" fill="none" stroke="${dark}" stroke-width="3"/>`,
    ).join("");
    // tau's tooltip script reads `series.querySelector(".series-line").points.getItem(i)`,
    // which returns only the FIRST polyline; with break splits that one is short and
    // getItem(i) throws IndexSizeError past the first run, killing the tooltip. Keep a
    // hidden full-coverage `.series-line` first in the group so the tooltip works at
    // every index while the visible broken polylines still draw the gaps.
    const full = `<polyline class="series-line" data-dark="${dark}" data-light="${light}" visibility="hidden" fill="none" stroke="${dark}" stroke-width="3" ` +
      `points="${values.map((v, i) => point(i, Number.isFinite(v) ? v : 0).map((c) => c.toFixed(1)).join(",")).join(" ")}"/>`;
    const labels = values.map((v) => !Number.isFinite(v) ? "Unknown" : (percent ? `${(v * 100).toFixed(1)}%` : fmtInt(Math.trunc(v)))).join("|");
    parts.push(
      `<g class="series" data-series-id="${seriesIndex}" data-name="${esc(name, true)}" data-labels="${esc(labels, true)}">` +
        full +
        broken +
        `<circle class="hover-point" data-dark="${dark}" data-light="${light}" r="5" fill="${dark}" visibility="hidden"/></g>`,
    );
  });
  let legendX = width - right;
  [...series].reverse().forEach(([name], i) => {
    const seriesIndex = series.length - 1 - i;
    const [dark, light] = seriesColor(name);
    legendX -= 18 + name.length * 8;
    parts.push(
      `<g class="series-toggle" data-series-id="${seriesIndex}" role="button" tabindex="0" aria-pressed="true">` +
        `<circle class="series-swatch" data-dark="${dark}" data-light="${light}" cx="${legendX.toFixed(1)}" cy="20" r="4" fill="${dark}"/>` +
        `<text class="legend" x="${(legendX + 8).toFixed(1)}" y="24">${esc(name)}</text></g>`,
    );
  });
  parts.push(
    `<text class="axis-label" x="${(left + plotWidth / 2).toFixed(1)}" y="${height - 4}" text-anchor="middle">Main request sequence (not time)</text></svg>`,
  );
  return parts.join("");
}

export function lineChartForTest(title, series, opts) {
  return lineChart(title, series, opts);
}

const figure = (chart) =>
  `<figure class="usage-figure">${chart}<button type="button" class="png-button" title="Download this chart as a PNG image">PNG</button></figure>`;

// ---------------------------------------------------------------------------
// Rule-based (non-LLM) cache-miss attribution
// ---------------------------------------------------------------------------

const MISS_THRESHOLD = 0.5; // hit rate below this gets an explanation row
const PREFIX_REUSE_THRESHOLD = 0.5;

function reusablePrefix(request) {
  const prompt = request.fresh + request.cached + request.cacheWrite;
  if (request.api !== "anthropic-messages") return prompt;
  const explicitlyCached = request.cached + request.cacheWrite;
  return explicitlyCached > 0 ? explicitlyCached : prompt;
}

export function analyzeMisses(requests, events) {
  const evByReq = new Map();
  for (const ev of events) {
    if (!evByReq.has(ev.requestNumber)) evByReq.set(ev.requestNumber, []);
    evByReq.get(ev.requestNumber).push(ev);
  }

  const noCacheReporting = requests.every((r) => r.cached === 0 && r.cacheWrite === 0);
  const misses = [];
  const summary = new Map();

  for (let i = 0; i < requests.length; i++) {
    const r = requests[i];
    // A turn sums many model calls, so its read share says nothing about prefix reuse between turns.
    if (r.scope === "turn") continue;
    const prompt = r.fresh + r.cached + r.cacheWrite;
    if (prompt <= 0) continue;
    const hit = r.cached / prompt;
    if (hit >= MISS_THRESHOLD) continue;

    const causes = [];
    const prev = i > 0 && requests[i - 1].scope !== "turn" ? requests[i - 1] : null;
    const expectedPrefix = prev ? reusablePrefix(prev) : 0;
    const prefixReuse = expectedPrefix > 0 ? Math.min(1, r.cached / expectedPrefix) : 0;

    if (i === 0) {
      causes.push(r.number === 1
        ? ["first request", "first recorded main request; earlier server cache state is unknown, so a cold start is not established"]
        : ["segment boundary", "first request in this view, not the first request of the session"]);
    }
    if (prev && (prev.provider !== r.provider || prev.model !== r.model)) {
      causes.push(["model switch", `${prev.provider}/${prev.model} -> ${r.provider}/${r.model}: provider/model changed; cache reuse across routes is unknown`]);
    }
    for (const ev of evByReq.get(r.number) || []) {
      if (ev.kind === "compaction") {
        causes.push(["compaction", "observed compaction rewrote context; a cache rebuild is possible, not proven"]);
      } else if (ev.kind === "context") {
        causes.push(["context edit", `${ev.label}: recorded context transformation; cache impact is unknown`]);
      } else if (ev.kind === "model" && r.number > 1 && !causes.some(([c]) => c === "model switch")) {
        causes.push(["model switch", `${ev.label}: provider/model changed; cache reuse across routes is unknown`]);
      } else if (ev.kind === "thinking" && r.number > 1) {
        causes.push(["thinking change", `${ev.label}: request parameters changed`]);
      }
    }
    if (prev && r.startMs !== null && prev.startMs !== null && r.startMs > prev.startMs) {
      const warmed = r.lastWarmAt !== null && r.lastWarmAt > prev.startMs;
      const referenceStartMs = warmed ? r.lastWarmAt : prev.startMs;
      const reference = prev.policyReferenceSeconds;
      if (reference > 0 && (r.startMs - referenceStartMs) / 1000 > reference && prefixReuse < PREFIX_REUSE_THRESHOLD && !causes.length) {
        const gapSource = warmed ? "gap since last completed warm" : "request-start gap";
        causes.push(["possible TTL expiry", `${gapSource} ${((r.startMs - referenceStartMs) / 60000).toFixed(1)}min crosses a recorded ${(reference / 60).toFixed(0)}min policy reference; not an idle gap or a server expiry measurement`]);
      }
    }
    if (prev && prefixReuse < PREFIX_REUSE_THRESHOLD && !causes.length) {
      const writeDetail = r.cacheWrite > 0 ? `; provider also reported ${r.cacheWrite.toLocaleString("en-US")} tokens written (prefix identity unknown)` : "";
      causes.push(["cache rebuild", `cache reads equal ${(prefixReuse * 100).toFixed(1)}% of the prior reported prompt reference; possible rebuild or changed prefix; actual server state and cause are unknown${writeDetail}`]);
    }
    if (r.cacheWrite > 0 && !causes.length) {
      causes.push(["cache write", `provider reported ${r.cacheWrite.toLocaleString("en-US")} tokens written; a low read-hit rate is expected while a prefix is created or extended`]);
    }
    if (prev && !causes.length) {
      const toolChars = (r.gapTools || []).reduce((sum, tool) => sum + tool.chars, 0);
      const toolTokens = Math.round(toolChars / 4);
      const toolDetail = toolTokens > 0 ? `, including ~${toolTokens.toLocaleString("en-US")} estimated tool-output tokens` : "";
      causes.push(["new input", `cache reads equal ${(prefixReuse * 100).toFixed(1)}% of the prior reported prompt reference; ${r.fresh.toLocaleString("en-US")} fresh tokens were reported; appended content is a possible explanation${toolDetail}`]);
    }
    if (!causes.length) {
      causes.push(["unclassified", "no causal evidence matched; the server cache state is unknown"]);
    }

    for (const [cause] of causes) {
      const s = summary.get(cause) || { count: 0, fresh: 0 };
      s.count += 1;
      s.fresh += r.fresh;
      summary.set(cause, s);
    }
    misses.push({ number: r.number, timestamp: r.timestamp, hit, fresh: r.fresh, causes });
  }

  const summaryArr = [...summary.entries()].sort((a, b) => b[1].fresh - a[1].fresh);
  return { misses, summary: summaryArr, noCacheReporting, threshold: MISS_THRESHOLD };
}

// Streak detection: many consecutive requests stuck in a mid hit-rate band.
// Persistent mid-band hit rate usually means each turn appends a lot of new
// content (big tool outputs / long replies), not a broken cache.
// Band starts at 50% so it lines up with the miss panel (<50%); per-request
// fresh must exceed STREAK_MIN_FRESH so tiny early-session prefixes (where a
// few hundred fresh tokens drag the ratio down) do not create fake streaks.
const STREAK_LOW = 0.5;
const STREAK_HIGH = 0.975;
const STREAK_MIN_LEN = 3;
const STREAK_MIN_FRESH = 800;   // tokens per request to count as a streak member
const STREAK_MIN_PROMPT = 4000; // ignore tiny prefixes where ratios are meaningless
// Requests that report cacheWrite are cache-creation/rebuild events, not
// append-heavy read-hit streak members, so they terminate the current streak.

export function analyzeStreaks(requests, events = []) {
  const streaks = [];
  let cur = null;
  let gaps = 0; // consecutive non-member requests inside the current run
  let prevKey = null;
  const resetBefore = new Set(events
    .filter((event) => event.kind === "compaction" || event.kind === "model" || event.kind === "context")
    .map((event) => event.requestNumber));
  const close = () => {
    if (cur && cur.hits.length >= STREAK_MIN_LEN) streaks.push(cur);
    cur = null;
    gaps = 0;
  };
  for (const r of requests) {
    const key = `${r.provider}/${r.model}`;
    if ((prevKey !== null && key !== prevKey) || resetBefore.has(r.number)) close();
    prevKey = key;
    if (r.cacheWrite > 0 || r.scope === "turn") {
      close();
      continue;
    }
    const prompt = r.fresh + r.cached;
    let hit = 0;
    let member = false;
    if (prompt >= STREAK_MIN_PROMPT) {
      hit = r.cached / prompt;
      member = hit >= STREAK_LOW && hit < STREAK_HIGH && r.fresh >= STREAK_MIN_FRESH;
    }
    if (member) {
      if (!cur) cur = { from: r.number, to: r.number, hits: [], fresh: 0, tools: new Map(), replyTokens: 0 };
      cur.to = r.number;
      cur.hits.push(hit);
      cur.fresh += r.fresh;
      cur.replyTokens += r.prevOutput;
      for (const g of r.gapTools || []) {
        const tok = Math.round(g.chars / 4); // ~4 chars per token
        cur.tools.set(g.tool, (cur.tools.get(g.tool) || 0) + tok);
      }
      gaps = 0;
    } else if (cur) {
      // tolerate a single healthy/outlier turn inside a streak; two end it
      gaps += 1;
      if (gaps >= 2) close();
    }
  }
  close();
  for (const s of streaks) {
    s.avgHit = s.hits.reduce((a, b) => a + b, 0) / s.hits.length;
    s.toolList = [...s.tools.entries()].sort((a, b) => b[1] - a[1]);
    s.toolTokens = s.toolList.reduce((sum, [, v]) => sum + v, 0);
    // how much of the fresh tokens the trace can explain (heuristic)
    s.coverage = s.fresh > 0 ? Math.min(1, (s.toolTokens + s.replyTokens) / s.fresh) : 0;
  }
  return streaks;
}

function renderStreakPanel(streaks) {
  const rows = streaks
    .map((s) => {
      const tools = s.toolList
        .slice(0, 4)
      .map(([t, v]) => `${esc(t)} ${fmtInt(v)}`)
        .join(", ");
      const pct = (x) => (x * 100).toFixed(1) + "%";
      return `<tr><td>#${s.from}–#${s.to}</td><td>${s.hits.length}</td><td>${pct(s.avgHit)}</td>` +
        `<td>${fmtInt(s.fresh)}</td>` +
        `<td style="white-space:normal">tool outputs: ${tools || "-"} · assistant replies: ${fmtInt(s.replyTokens)} · trace estimate / fresh ~${pct(s.coverage)} of fresh</td></tr>`;
    })
    .join("");
  return `<div class="usage-panel"><h2>Hit-rate streak analysis</h2>` +
    `<p class="usage-note">Rule-based, no LLM. A streak is ${STREAK_MIN_LEN}+ requests (single healthy outlier tolerated) with hit rate ` +
    `${(STREAK_LOW * 100).toFixed(0)}–${(STREAK_HIGH * 100).toFixed(1)}% (requests reporting cacheWrite break the streak; fresh ≥ ${STREAK_MIN_FRESH} tok, prefix ≥ ${STREAK_MIN_PROMPT}): ` +
    `appended tool outputs or replies are possible contributors, not proof of cache health or failure. ` +
    `Below ${(MISS_THRESHOLD * 100).toFixed(0)}% see the miss panel above. Tool tokens estimated at 4 chars/token.</p>` +
    `<div class="usage-table-wrap" style="max-height:260px"><table>` +
    `<thead><tr><th>Requests</th><th>Turns</th><th>Avg hit</th><th>Total fresh</th><th>Trace (fresh composition)</th></tr></thead>` +
    `<tbody>${rows || `<tr><td colspan="5" class="empty">No mid-band streaks found.</td></tr>`}</tbody></table></div></div>`;
}

function renderMissPanel(miss) {
  if (miss.noCacheReporting) {
    return `<div class="usage-panel"><h2>Cache miss analysis</h2>` +
      `<p class="empty">No cache reads or writes were reported. The provider may omit cache token fields, caching may be disabled, or this session may not have reused a prefix; hit rate cannot be determined.</p></div>`;
  }
  const summaryHtml = miss.summary
    .map(([cause, s]) => `<div class="usage-tool"><span>${esc(cause)} (${s.count})</span><strong>${fmtInt(s.fresh)} fresh</strong></div>`)
    .join("") || `<p class="empty">No request fell below ${(miss.threshold * 100).toFixed(0)}% hit rate.</p>`;
  const rows = miss.misses
    .map((m) =>
      `<tr><td>${m.number}</td><td>${esc(m.timestamp)}</td><td>${fmtPct1(m.hit)}</td><td>${fmtInt(m.fresh)}</td>` +
      `<td style="white-space:normal">${m.causes.map(([c, d]) => `<strong>${esc(c)}</strong>: ${esc(d)}`).join("<br>")}</td></tr>`,
    )
    .join("");
  return `<div class="usage-panel"><h2>Cache miss analysis</h2>` +
    `<p class="usage-note">Rule-based attribution, no LLM. Rows are requests below ${(miss.threshold * 100).toFixed(0)}% hit rate. ` +
    `Observed usage and context events are facts; causes are possibilities. Policy references are not measured expiry times. Without historical request parameters, retention is unknown. No universal TTL is assumed.</p>` +
    `<div class="usage-table-wrap" style="max-height:340px"><table>` +
    `<thead><tr><th>#</th><th>Time</th><th>Hit rate</th><th>Fresh</th><th>Evidence / possible cause</th></tr></thead>` +
    `<tbody>${rows || `<tr><td colspan="5" class="empty">None</td></tr>`}</tbody></table></div>` +
    `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin-top:12px">${summaryHtml}</div></div>`;
}

// ---------------------------------------------------------------------------
// render_usage_dashboard port
// ---------------------------------------------------------------------------

export function buildContextSegments(requests, events) {
  const starts = new Set(events
    .filter((event) => (event.kind === "compaction" || event.kind === "model" || event.kind === "context") && event.requestNumber >= 1 && event.requestNumber <= requests.length)
    .map((event) => event.requestNumber));
  const segments = [];
  let start = 0;
  for (let index = 1; index < requests.length; index++) {
    if (!starts.has(requests[index].number)) continue;
    segments.push({ number: segments.length + 1, requests: requests.slice(start, index) });
    start = index;
  }
  segments.push({ number: segments.length + 1, requests: requests.slice(start) });
  return segments;
}

function countToolCalls(requests) {
  const counts = new Map();
  for (const request of requests) {
    for (const name of request.calledTools || []) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function eventsForRequests(events, requests) {
  if (!requests.length) return [];
  const from = requests[0].number;
  const to = requests[requests.length - 1].number;
  return events.filter((event) => event.requestNumber >= from && event.requestNumber <= to);
}

export function chartEvents(events, requests) {
  if (!requests.length) return [];
  const first = requests[0].number;
  return events.map((event) => ({
    ...event,
    requestNumber: event.requestNumber - first + 1, // relative, for tau's data-request matching
    globalRequestNumber: event.requestNumber,        // absolute, for readable labels
  }));
}

function renderDashboardView(requests, events, toolCalls, compactions, scopeLabel) {
  const timestamps = requests.map((r) => r.timestamp);
  const requestNumbers = requests.map((r) => r.number);
  const cached = requests.map((r) => r.cached);
  const cacheWrites = requests.map((r) => r.cacheWrite);
  const fresh = requests.map((r) => r.fresh);
  const outputs = requests.map((r) => r.output);
  const reasoning = requests.map((r) => r.reasoning);
  const rates = requests.map((r) => (r.fresh + r.cached + r.cacheWrite > 0 ? r.cached / (r.fresh + r.cached + r.cacheWrite) : 0));
  const contextBreakBefore = new Set();
  const cacheBreakBefore = new Set();
  const resetBefore = new Set(events
    .filter((event) => event.kind === "compaction" || event.kind === "model" || event.kind === "context")
    .map((event) => event.requestNumber));
  const cumulativeRates = [];
  let runCached = 0, runPrompt = 0;
  let previousKey = null;
  let cacheWindows = 1;
  let currentWindowStart = 0;
  for (let index = 0; index < requests.length; index++) {
    const r = requests[index];
    const key = `${r.provider}/${r.model}`;
    const contextReset = index > 0 && events.some((event) => (event.kind === "compaction" || event.kind === "model" || event.kind === "context") && event.requestNumber === r.number);
    const cacheReset = index > 0 && (resetBefore.has(r.number) || (previousKey !== null && key !== previousKey));
    if (contextReset) contextBreakBefore.add(index);
    if (cacheReset) {
      cacheBreakBefore.add(index);
      cacheWindows += 1;
      currentWindowStart = index;
      runCached = 0;
      runPrompt = 0;
    }
    runCached += r.cached;
    runPrompt += r.fresh + r.cached + r.cacheWrite;
    cumulativeRates.push(runPrompt > 0 ? runCached / runPrompt : 0);
    previousKey = key;
  }

  const tot = (f) => requests.reduce((s, r) => s + f(r), 0);
  const totalFresh = tot((r) => r.fresh), totalCached = tot((r) => r.cached),
    totalWrite = tot((r) => r.cacheWrite), totalPrompt = totalFresh + totalCached + totalWrite,
    totalOutput = tot((r) => r.output);
  const cacheHitRate = totalPrompt > 0 && (totalCached > 0 || totalWrite > 0) ? totalCached / totalPrompt : null;
  const windowRequests = requests.slice(currentWindowStart);
  const windowPrompt = windowRequests.reduce((sum, r) => sum + r.fresh + r.cached + r.cacheWrite, 0);
  const windowCached = windowRequests.reduce((sum, r) => sum + r.cached, 0);
  const windowHitRate = windowPrompt > 0 && (windowCached > 0 || windowRequests.some((r) => r.cacheWrite > 0))
    ? windowCached / windowPrompt
    : null;

  const cards = [
    ["Scope", scopeLabel],
    [requests.some((r) => r.scope === "turn") ? "Requests / ACP turns" : "Model requests", fmtInt(requests.length)],
    ["View cache hit rate", cacheHitRate !== null ? fmtPct1(cacheHitRate) : "N/A"],
    ["Latest cache window", `#${cacheWindows} · ${windowHitRate !== null ? fmtPct1(windowHitRate) : "N/A"}`],
    ["Cached input", fmtInt(totalCached)],
    ["Reported cache writes", fmtInt(totalWrite)],
    ["Fresh input", fmtInt(totalFresh)],
    ["Total prompt input", fmtInt(totalPrompt)],
    ["Output tokens", fmtInt(totalOutput)],
    ["Compactions in view", String(compactions)],
  ];
  const cardsHtml = cards
    .map(([l, v]) => `<div class="usage-card"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`)
    .join("");

  const eventMarkers = chartEvents(events, requests);
  const charts = [
    figure(lineChart("Prompt input by request",
      [["cached", cached], ["cache writes", cacheWrites], ["fresh", fresh]],
      { timestamps, requestNumbers, events: eventMarkers, breakBefore: contextBreakBefore })),
  ];
  if (cacheHitRate !== null) {
    charts.push(figure(lineChart("Cache hit rate",
      [["request", rates], ["segment cumulative", cumulativeRates]],
      { yMax: 1.0, percent: true, timestamps, requestNumbers, events: eventMarkers, breakBefore: cacheBreakBefore })));
  }
  charts.push(figure(lineChart("Output and reasoning tokens",
    [["output", outputs], ["reasoning", reasoning]], { timestamps, requestNumbers, events: eventMarkers, breakBefore: contextBreakBefore })));

  const showHit = cacheHitRate !== null;
  const rows = requests
    .map((r) =>
      `<tr><td>${r.number}${r.scope === "turn" ? " (turn)" : ""}</td><td>${esc(r.timestamp)}</td><td>${esc(r.provider)}</td>` +
      `<td>${r.responseProvider ? esc(r.responseProvider) : "-"}</td>` +
      `<td>${esc(r.model)}</td><td>${fmtInt(r.fresh)}</td><td>${fmtInt(r.cached)}</td>` +
      `<td>${fmtInt(r.cacheWrite)}</td><td>${fmtInt(r.fresh + r.cached + r.cacheWrite)}</td>` +
      `<td>${showHit ? fmtPct1(r.cached / Math.max(1, r.fresh + r.cached + r.cacheWrite)) : "N/A"}</td>` +
      `<td>${fmtInt(r.output)}</td><td>${Number.isFinite(r.reasoning) ? fmtInt(r.reasoning) : "Unknown"}</td>` +
      `<td>${fmtDuration(r.durationMs)}</td><td>${fmtDuration(r.startGapMs)}</td><td>${fmtDuration(r.idleMs)}</td>` +
      `<td>${esc(hhmmss(r.isoTs))}</td><td>${esc(policyLabel(r))}</td>` +
      `<td>${r.lastWarmAt === null ? "Unknown" : esc(hhmmss(r.lastWarmAt))}</td><td>${esc(r.stopReason, true)}</td></tr>`,
    )
    .join("");

  const toolRows =
    toolCalls.map(([name, c]) => `<div class="usage-tool"><span>${esc(name)}</span><strong>${c}</strong></div>`).join("") ||
    `<p class="empty">No tool calls.</p>`;

  return (
    `<div class="usage-cards">${cardsHtml}</div>` +
    `<p class="usage-note">Prompt and output lines break at a Context segment boundary (compaction, context edit, or model change). Segment cumulative hit rate resets at each such boundary. ` +
    `The x-axis is request sequence, not elapsed time. Cache hit rate = cacheRead / (input + cacheRead + cacheWrite). These are provider/Pi-reported usage values, not server cache telemetry. Auxiliary calls are separate; unreported reasoning is Unknown.` +
    (requests.some((r) => r.scope === "turn")
      ? ` Rows marked (turn) are one Pi ACP turn: AGY's whole-turn sum over every model call it made, not one model request. Fresh = uncached input, cached and written are separate counts, and reasoning is a subset of output. Their hit rate is a turn-level ratio; miss and streak analysis skip them and no prefix reuse is inferred.`
      : "") + `</p>` +
    `<div class="usage-charts">${charts.join("")}</div>` +
    renderMissPanel(analyzeMisses(requests, events)) +
    renderStreakPanel(analyzeStreaks(requests, events)) +
    `<div class="usage-details">` +
    `<div class="usage-panel"><h2>Requests</h2><div class="usage-table-wrap"><table>` +
    `<thead><tr><th>#</th><th>Request start</th><th>Provider</th><th>Response Provider</th><th>Model</th>` +
    `<th>Fresh</th><th>Cached</th><th>Written</th><th>Prompt</th><th>Hit rate</th><th>Output</th>` +
    `<th>Reasoning</th><th>Response duration</th><th>Start-to-start</th><th>Gap after response</th><th>Recorded at</th><th>Policy reference (not expiry)</th><th>Last completed warm with cache usage</th>` +
    `<th>Stop</th></tr></thead><tbody>${rows}</tbody></table></div></div>` +
    `<div class="usage-panel"><h2>Tool calls</h2>${toolRows}</div>` +
    `</div>`
  );
}

export function renderDashboard(data) {
  const { requests, events, toolCalls, compactions } = data;
  const skipped = data.skippedAcpTurns > 0
    ? `<p class="usage-note">${data.skippedAcpTurns} Pi ACP turn${data.skippedAcpTurns === 1 ? "" : "s"} skipped: no complete acpTurnUsage was recorded. Context size is not cumulative usage. Turn usage is Unknown.</p>`
    : "";
  if (!requests.length) {
    return skipped + `<p class="empty">No main assistant responses with token usage were found in this session.</p>` + renderAuxiliaryUsage(data.auxiliary);
  }

  const segments = buildContextSegments(requests, events);
  const latest = segments[segments.length - 1];
  const allView = renderDashboardView(requests, events, toolCalls, compactions, `All ${segments.length} context segment${segments.length === 1 ? "" : "s"}`);
  const segmentViews = segments.map((segment) => {
    const segmentEvents = eventsForRequests(events, segment.requests);
    const startsWithCompaction = segmentEvents.some((event) => event.kind === "compaction" && event.requestNumber === segment.requests[0].number);
    const first = segment.requests[0];
    const model = first ? `${first.provider}/${first.model}` : "";
    const label = `Context segment ${segment.number}${model ? ` · ${model}` : ""}${segment.number === latest.number ? " (latest)" : ""}`;
    return {
      id: `segment-${segment.number}`,
      label,
      html: renderDashboardView(
        segment.requests,
        segmentEvents,
        countToolCalls(segment.requests),
        startsWithCompaction ? 1 : 0,
        label,
      ),
    };
  });
  const options = [
    `<option value="all">All context segments</option>`,
    ...segmentViews.map((view) => `<option value="${view.id}"${view.id === `segment-${latest.number}` ? " selected" : ""}>${esc(view.label)}</option>`),
  ].join("");
  const views = [
    `<section class="usage-context-view" data-context-view="all" hidden>${allView}</section>`,
    ...segmentViews.map((view) => `<section class="usage-context-view" data-context-view="${view.id}"${view.id === `segment-${latest.number}` ? "" : " hidden"}>${view.html}</section>`),
  ].join("");

  // ONE shared tooltip for the whole page. tau's script grabs the first
  // `.usage-tooltip` in the document; with one per view that element lived in
  // the (hidden) all-history section, so segment views set text on an element
  // whose ancestor was display:none -> nothing painted. A single tooltip
  // outside the view sections renders under every view.
  return `<div class="usage-view-controls"><label for="context-segment-select">View</label>` +
    `<select id="context-segment-select" data-context-segment-select>${options}</select>` +
    `<span>Default: latest Context segment. All-history values remain available; cache metrics reset where compaction rewrites the prefix or the model changes.</span></div>` +
    skipped + views + renderAuxiliaryUsage(data.auxiliary) +
    `<div class="usage-tooltip" role="status" aria-live="polite"></div>`;
}

// ---------------------------------------------------------------------------
// Full page
// ---------------------------------------------------------------------------

export function buildCacheExportHtml(data, opts = {}) {
  const title = opts.title || "cache export";
  const n = data.requests.length;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root {
  --bg: #000000; --surface: #101419; --surface-2: #161b21; --text: #d8dee9;
  --bright: #e5e7eb; --muted: #667085; --line: #141922; --line-strong: #2d3748;
  --accent: #a7f3f0; --accent-text: #061a1a; --accent-soft: #a7f3f0;
  --mono: "JetBrains Mono", "SFMono-Regular", Consolas, Menlo, monospace;
}
html { background: var(--bg); }
body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--mono); font-size: 15px; line-height: 1.6; }
main { max-width: 1080px; margin: 0 auto; padding: 40px 24px 80px; }
.eyebrow { color: var(--accent); font-size: .68rem; letter-spacing: .18em; text-transform: uppercase; }
.eyebrow::before { content: "$ "; color: var(--muted); }
h1 { color: var(--bright); font-size: 1.6rem; font-weight: 500; margin: 6px 0 4px; }
.sub { color: var(--muted); font-size: .78rem; margin: 0 0 30px; }
.usage-shell { margin-top: 18px; }
.usage-view-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 9px 12px; margin-bottom: 18px; color: var(--muted); font-size: .78rem; }
.usage-view-controls label { color: var(--bright); }
.usage-view-controls select { background: var(--surface-2); border: 1px solid var(--line-strong); border-radius: 4px; color: var(--text); font: inherit; padding: 5px 8px; }
.usage-context-view[hidden] { display: none; }
/* keep hover points visible on dark page chrome for both chart palettes */
.hover-point { stroke: #ffffff; stroke-width: 2; }
${USAGE_STYLES}
</style></head>
<body><main>
<div class="eyebrow">usage &amp; cache</div>
<h1>${esc(title)}</h1>
<p class="sub">tau-style dashboard rendered by pi-cache-dashboard · ${n} ${data.requests.some(r => r.scope === "turn") ? "requests / ACP turns" : "requests"} · times in ${esc(tzLabel())}${opts.sessionId ? " · session " + esc(opts.sessionId) : ""}</p>
<section class="usage-shell" id="panel-usage">${renderDashboard(data)}</section>
<script>${USAGE_SCRIPT}
for (const select of document.querySelectorAll("[data-context-segment-select]")) {
  const shell = select.closest(".usage-shell");
  const show = () => shell.querySelectorAll("[data-context-view]").forEach((view) => {
    view.hidden = view.dataset.contextView !== select.value;
  });
  select.addEventListener("change", show);
  show();
}
// tau's tooltip hardcodes "Request " + (index + 1), which is relative inside a
// segment view while the x-axis shows global request numbers. Rewrite the
// tooltip's leading request number to the chart's global number on hover.
// Registered after tau's own pointermove listener, so it runs after tau writes.
document.querySelectorAll(".usage-chart").forEach((chart) => {
  const nums = (chart.dataset.requestnumbers || "").split("|").map(Number);
  chart.addEventListener("pointermove", () => {
    const tooltip = document.querySelector(".usage-tooltip");
    if (!tooltip) return;
    const m = tooltip.textContent.match(/^Request (\\d+)/);
    if (!m) return;
    const index = Number(m[1]) - 1;
    chart.querySelectorAll(".series").forEach((series) => {
      if ((series.dataset.labels || "").split("|")[index] === "Unknown") {
        series.querySelector(".hover-point")?.setAttribute("visibility", "hidden");
      }
    });
    const global = nums[Number(m[1]) - 1];
    if (global && global !== Number(m[1])) {
      tooltip.textContent = tooltip.textContent.replace(/^Request \\d+/, "Request " + global);
    }
  });
});
</script>
</main></body></html>`;
}
