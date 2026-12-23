#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { connect } from "./cdp.js";
import { findLatestLogFile, findLogFileForTarget } from "./log-files.js";

const NOISE_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "connection",
  "dnt",
  "keep-alive",
  "priority",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-user",
  "upgrade-insecure-requests",
  "user-agent",
]);

function printUsage() {
  console.log("Usage: net-summary.js [--file <path>] [--headers [url-filter]] [--cookies] [--limit <n>] [--raw]");
  console.log("  (default)             status counts and failures from latest log");
  console.log("  --headers [filter]    request/response headers and blocked cookies (redacted by default)");
  console.log("  --cookies             live cookies for active tab context (incl. HttpOnly) + blocked cookies");
  console.log("  --limit <n>           max entries for --headers (default 10)");
  console.log("  --raw                 show unredacted values and all boilerplate headers");
}

const args = process.argv.slice(2);
let filePath = null;
let showHeaders = false;
let headerFilter = "";
let showCookies = false;
let raw = false;
let limit = 10;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--help" || arg === "-h") {
    printUsage();
    process.exit(0);
  } else if (arg === "--file") {
    filePath = args[++i];
    if (!filePath || filePath.startsWith("--")) {
      console.error("✗ --file requires a path");
      process.exit(1);
    }
  } else if (arg === "--headers") {
    showHeaders = true;
    if (args[i + 1] && !args[i + 1].startsWith("--")) {
      headerFilter = args[++i];
    }
  } else if (arg === "--cookies") {
    showCookies = true;
  } else if (arg === "--raw") {
    raw = true;
  } else if (arg === "--limit") {
    limit = Number(args[++i]);
    if (!Number.isInteger(limit) || limit <= 0) {
      console.error("✗ --limit requires a positive integer");
      process.exit(1);
    }
  } else {
    console.error(`✗ Unknown argument: ${arg}`);
    printUsage();
    process.exit(1);
  }
}

function headerLogPath(logFile) {
  return logFile ? logFile.replace(/\.jsonl$/, ".headers.ndjson") : null;
}

function normalizeHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (v === undefined || v === null) continue;
    const key = k.toLowerCase();
    const val = String(v);
    out[key] = out[key] && key === "set-cookie" ? `${out[key]}\n${val}` : val;
  }
  return out;
}

function redactCookieHeader(value) {
  return value
    .split(";")
    .map((part) => {
      const trimmed = part.trim();
      const eq = trimmed.indexOf("=");
      return eq > 0 ? `${trimmed.slice(0, eq)}=[redacted]` : trimmed;
    })
    .filter(Boolean)
    .join("; ");
}

function redactSetCookie(value) {
  return value
    .split("\n")
    .map((line) => {
      const parts = line.split(";");
      const first = parts[0] || "";
      const eq = first.indexOf("=");
      parts[0] = eq > 0 ? `${first.slice(0, eq).trim()}=[redacted]` : first.trim();
      return parts.map((p) => p.trim()).filter(Boolean).join("; ");
    })
    .join(" | ");
}

function redactAuth(value) {
  const space = value.indexOf(" ");
  return space > 0 ? `${value.slice(0, space)} [redacted]` : "[redacted]";
}

function formatHeaderValue(key, value) {
  if (raw) return key === "set-cookie" ? value.replace(/\n/g, " | ") : value;
  if (key === "cookie") return redactCookieHeader(value);
  if (key === "set-cookie") return redactSetCookie(value);
  if (key === "authorization" || key === "proxy-authorization") return redactAuth(value);
  return value;
}

function readHeaderRecords(logFile) {
  const path = headerLogPath(logFile);
  if (!path || !existsSync(path)) return [];
  const byId = new Map();
  const order = [];
  const ensure = (id) => {
    if (!byId.has(id)) {
      const entry = {
        requestId: id,
        method: null,
        url: null,
        status: null,
        reqHeaders: {},
        resHeaders: {},
        blockedReq: [],
        blockedRes: [],
      };
      byId.set(id, entry);
      order.push(entry);
    }
    return byId.get(id);
  };

  for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean)) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const entry = ensure(rec.requestId);
    if (rec.type === "request") {
      entry.method = rec.method || entry.method;
      entry.url = rec.url || entry.url;
      Object.assign(entry.reqHeaders, normalizeHeaders(rec.headers));
    } else if (rec.type === "request.extra") {
      Object.assign(entry.reqHeaders, normalizeHeaders(rec.headers));
      if (Array.isArray(rec.blockedCookies)) entry.blockedReq.push(...rec.blockedCookies);
    } else if (rec.type === "response") {
      entry.url = entry.url || rec.url;
      entry.status = rec.status ?? entry.status;
      Object.assign(entry.resHeaders, normalizeHeaders(rec.headers));
    } else if (rec.type === "response.extra") {
      entry.status = rec.statusCode ?? entry.status;
      Object.assign(entry.resHeaders, normalizeHeaders(rec.headers));
      if (Array.isArray(rec.blockedCookies)) entry.blockedRes.push(...rec.blockedCookies);
    }
  }
  return order;
}

function formatHeadersLine(headers) {
  const pairs = [];
  for (const [k, v] of Object.entries(headers)) {
    if (!raw && NOISE_HEADERS.has(k)) continue;
    pairs.push(`${k}=${formatHeaderValue(k, v)}`);
  }
  return pairs.join("; ");
}

if (showCookies) {
  let cdp;
  try {
    cdp = await connect(5000);
    const page = (await cdp.getPages()).at(-1);
    if (!page) {
      console.error("✗ No active tab found");
      process.exit(1);
    }
    const sessionId = await cdp.attachToPage(page.targetId);
    let cookies;
    try {
      const params = page.browserContextId ? { browserContextId: page.browserContextId } : {};
      ({ cookies } = await cdp.send("Storage.getCookies", params, sessionId));
    } catch {
      ({ cookies } = await cdp.send("Network.getCookies", {}, sessionId));
    }
    console.log(`cookies (${cookies.length}):`);
    for (const c of cookies) {
      const flags = [];
      if (c.domain) flags.push(`domain=${c.domain}`);
      if (c.path) flags.push(`path=${c.path}`);
      if (c.httpOnly) flags.push("HttpOnly");
      if (c.secure) flags.push("Secure");
      if (c.sameSite) flags.push(`SameSite=${c.sameSite}`);
      const val = raw ? c.value : "[redacted]";
      console.log(`- ${c.name}=${val} (${flags.join(", ")})`);
    }
    const resolvedFile = filePath || findLogFileForTarget(page.targetId) || findLatestLogFile();
    const blocked = readHeaderRecords(resolvedFile).flatMap((r) => [
      ...r.blockedReq.map((b) => ({ phase: "req", url: r.url, ...b })),
      ...r.blockedRes.map((b) => ({ phase: "res", url: r.url, ...b })),
    ]);
    if (blocked.length > 0) {
      console.log(`blocked (${blocked.length}):`);
      for (const b of blocked.slice(-20)) {
        console.log(`- [${b.phase}] ${b.name || "(unnamed)"} [${(b.blockedReasons || []).join(", ")}] ${b.url || ""}`.trim());
      }
    }
  } catch (e) {
    console.error("✗ cookies failed:", e.message);
    process.exit(1);
  } finally {
    if (cdp) cdp.close();
  }
  if (!showHeaders) process.exit(0);
}

const resolvedFile = filePath || findLatestLogFile();
if (!resolvedFile) {
  console.error("✗ No log file found");
  process.exit(1);
}

if (showHeaders) {
  const filterLower = headerFilter.toLowerCase();
  const records = readHeaderRecords(resolvedFile).filter(
    (r) => !filterLower || (r.url || "").toLowerCase().includes(filterLower),
  );
  const slice = records.slice(-limit);
  console.log(`file: ${headerLogPath(resolvedFile)}`);
  console.log(`matched: ${records.length} (showing ${slice.length})`);
  for (const r of slice) {
    console.log(`${r.method || "?"} ${r.status ?? "-"} ${r.url || "(unknown)"}`);
    const reqLine = formatHeadersLine(r.reqHeaders);
    const resLine = formatHeadersLine(r.resHeaders);
    if (reqLine) console.log(`  req: ${reqLine}`);
    if (resLine) console.log(`  res: ${resLine}`);
    for (const b of r.blockedReq) {
      console.log(`  blocked(req): ${b.name || "(unnamed)"} [${(b.blockedReasons || []).join(", ")}]`);
    }
    for (const b of r.blockedRes) {
      console.log(`  blocked(res): ${b.name || "(unnamed)"} [${(b.blockedReasons || []).join(", ")}]`);
    }
  }
  process.exit(0);
}

const statusCounts = new Map();
const failures = [];
let totalResponses = 0;
let totalRequests = 0;
let blockedCookies = 0;

try {
  const data = readFileSync(resolvedFile, "utf8");
  const lines = data.split("\n").filter(Boolean);
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "network.request") {
      totalRequests += 1;
    } else if (entry.type === "network.response") {
      totalResponses += 1;
      const status = String(entry.status ?? "unknown");
      statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
    } else if (entry.type === "network.failure") {
      failures.push({
        requestId: entry.requestId,
        errorText: entry.errorText,
      });
    } else if (entry.type === "network.cookie_blocked") {
      blockedCookies += Array.isArray(entry.blockedCookies) ? entry.blockedCookies.length : 1;
    }
  }
} catch (e) {
  console.error("✗ summary failed:", e.message);
  process.exit(1);
}

console.log(`file: ${resolvedFile}`);
console.log(`requests: ${totalRequests}`);
console.log(`responses: ${totalResponses}`);

const statuses = Array.from(statusCounts.entries()).sort(
  (a, b) => Number(a[0]) - Number(b[0]),
);
for (const [status, count] of statuses) {
  console.log(`status ${status}: ${count}`);
}

if (blockedCookies > 0) {
  console.log(`blocked cookies: ${blockedCookies} (use --headers or --cookies for details)`);
}

if (failures.length > 0) {
  console.log("failures:");
  for (const failure of failures.slice(0, 10)) {
    console.log(`- ${failure.errorText || "unknown"} (${failure.requestId})`);
  }
  if (failures.length > 10) {
    console.log(`- ... ${failures.length - 10} more`);
  }
}
