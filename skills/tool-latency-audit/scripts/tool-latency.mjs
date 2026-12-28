#!/usr/bin/env node
// Measure time spent waiting on tool calls in local Pi sessions.
// Pairs assistant toolCall emissions with subsequent toolResult timestamps so batched/parallel
// tool calls are attributed without double-counting wall-clock wait time.
// Usage: tool-latency.mjs [--cwd DIR | --all] [--days N] [--top N] [--sessions DIR] [--json]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

const MAX_REASONABLE_CALL_MS = 60 * 60 * 1000; // Ignore >1h gaps (e.g. laptop sleep / idle suspend)
const MAX_ACTIVE_GAP_MS = 5 * 60 * 1000; // Cap inter-event gaps when summing active session time

const args = process.argv.slice(2);
let cwdFilter;
let allRepos = false;
let days = 30;
let top = 15;
let sessionsDirectory = process.env.PI_CODING_AGENT_SESSION_DIR || join(homedir(), ".pi", "agent", "sessions");
let json = false;

for (let i = 0; i < args.length; i++) {
	const arg = args[i];
	if (arg === "--cwd") cwdFilter = resolve(args[++i] ?? "");
	else if (arg === "--all") allRepos = true;
	else if (arg === "--days") days = Number(args[++i]);
	else if (arg === "--top") top = Number(args[++i]);
	else if (arg === "--sessions") sessionsDirectory = args[++i];
	else if (arg === "--json") json = true;
	else if (arg === "-h" || arg === "--help") {
		console.log("Usage: tool-latency.mjs [--cwd DIR | --all] [--days N] [--top N] [--sessions DIR] [--json]");
		process.exit(0);
	} else {
		throw new Error(`Unknown option: ${arg}`);
	}
}
if (!(days > 0)) throw new Error("--days needs a positive number.");
if (!Number.isInteger(top) || top < 1) throw new Error("--top needs a positive integer.");
if (!allRepos && !cwdFilter) cwdFilter = resolve(process.cwd());

const since = Date.now() - days * 86_400_000;

function sessionFiles(directory) {
	const files = [];
	let entries;
	try {
		entries = readdirSync(directory, { withFileTypes: true });
	} catch {
		return files;
	}
	for (const entry of entries) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) files.push(...sessionFiles(path));
		else if (entry.name.endsWith(".jsonl")) {
			try {
				if (statSync(path).mtimeMs >= since) files.push(path);
			} catch {}
		}
	}
	return files;
}

function matchesCwd(sessionCwd, filter) {
	if (!filter) return true;
	if (typeof sessionCwd !== "string" || !sessionCwd) return false;
	const normalized = resolve(sessionCwd);
	return normalized === filter || normalized.startsWith(`${filter}/`);
}

function entryTimestampMs(entry) {
	// Prefer entry.timestamp (recorded when Pi appends the completed message to the session).
	// On assistant messages, message.timestamp is created at stream start, so using it would
	// erroneously include LLM thinking/generation time in the first tool call's duration.
	if (typeof entry?.timestamp === "string") {
		const parsed = Date.parse(entry.timestamp);
		if (Number.isFinite(parsed)) return parsed;
	}
	if (typeof entry?.message?.timestamp === "number" && Number.isFinite(entry.message.timestamp)) {
		return entry.message.timestamp;
	}
	return undefined;
}

function normalizeBashCommand(command) {
	if (typeof command !== "string") return "(unknown)";
	const lines = command.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
	// Skip leading `cd ...` lines and strip inline `cd ... &&` / `cd ... ;` prefixes.
	let firstLine = lines.find((line) => !/^cd\s+[^&;]+$/.test(line)) ?? lines[0] ?? "";
	let rest = firstLine.replace(/^(?:cd\s+[^&;]+(?:&&|;)\s*)+/, "").trim();
	while (/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+/.test(rest)) {
		rest = rest.replace(/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+/, "");
	}
	const tokens = rest.split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return "(empty)";
	const head = tokens[0];
	// Keep subcommand or script target for common runners.
	if (["npm", "pnpm", "yarn", "bun", "npx", "git", "gh", "cargo", "go", "docker", "kubectl", "pi", "herdr", "tapd"].includes(head)) {
		if (head === "npm" && tokens[1] === "--prefix" && tokens.length >= 4) {
			return `${head} --prefix ${tokens[2]} ${tokens[3]}`;
		}
		return tokens.slice(0, 2).join(" ");
	}
	if (["node", "python", "python3", "bash", "sh"].includes(head)) {
		const target = tokens.slice(1).find((t) => !t.startsWith("-"));
		return target ? `${head} ${target}` : head;
	}
	return head;
}

function summarizeArgs(toolName, argsObj) {
	if (!argsObj || typeof argsObj !== "object") return "";
	if (toolName === "bash" && typeof argsObj.command === "string") {
		return argsObj.command.replace(/\s+/g, " ").trim().slice(0, 120);
	}
	for (const key of ["path", "file", "pattern", "query", "action", "command", "url"]) {
		if (typeof argsObj[key] === "string" && argsObj[key].trim()) {
			return `${key}=${argsObj[key].trim().slice(0, 100)}`;
		}
	}
	return "";
}

function percentile(sorted, p) {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
	return sorted[idx];
}

function formatMs(ms) {
	if (ms < 1000) return `${Math.round(ms)}ms`;
	const sec = ms / 1000;
	if (sec < 60) return `${sec.toFixed(1)}s`;
	const min = Math.floor(sec / 60);
	const remSec = Math.round(sec % 60);
	if (min < 60) return remSec ? `${min}m ${remSec}s` : `${min}m`;
	const hrs = Math.floor(min / 60);
	const remMin = min % 60;
	return remMin ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

function summarizeGroup(map) {
	return [...map.entries()]
		.map(([name, item]) => {
			const sorted = [...item.durations].sort((a, b) => a - b);
			return {
				name,
				calls: item.calls,
				errors: item.errors,
				totalMs: item.totalMs,
				errorMs: item.errorMs,
				p50Ms: percentile(sorted, 0.5),
				p95Ms: percentile(sorted, 0.95),
				maxMs: sorted.at(-1) ?? 0,
			};
		})
		.sort((a, b) => b.totalMs - a.totalMs || b.calls - a.calls);
}

const files = sessionFiles(sessionsDirectory);
let matchedSessions = 0;
let totalActiveMs = 0;
let totalToolWaitMs = 0;
let totalErrorWaitMs = 0;
let totalCalls = 0;
let totalErrors = 0;
let skippedOutliers = 0;

const byTool = new Map();
const byBash = new Map();
const slowestCalls = [];

const addMetric = (map, key, durationMs, isError) => {
	const entry = map.get(key) ?? { calls: 0, errors: 0, totalMs: 0, errorMs: 0, durations: [] };
	entry.calls++;
	entry.totalMs += durationMs;
	if (isError) {
		entry.errors++;
		entry.errorMs += durationMs;
	}
	entry.durations.push(durationMs);
	map.set(key, entry);
};

for (const file of files) {
	const content = readFileSync(file, "utf8");
	const lines = content.split("\n");
	let sessionCwd;
	let headerChecked = false;
	let lastEventTs;
	let batchCursorTs;
	const pendingCalls = new Map();

	for (const line of lines) {
		if (!line.trim()) continue;
		let entry;
		try { entry = JSON.parse(line); } catch { continue; }

		if (entry.type === "session" && !headerChecked) {
			headerChecked = true;
			sessionCwd = entry.cwd;
			if (!allRepos && !matchesCwd(sessionCwd, cwdFilter)) break;
			matchedSessions++;
			continue;
		}
		if (!headerChecked) {
			headerChecked = true;
			if (!allRepos) break;
			matchedSessions++;
		}

		const ts = entryTimestampMs(entry);
		if (ts !== undefined && ts < since) continue;
		if (ts !== undefined) {
			if (lastEventTs !== undefined && ts > lastEventTs && ts - lastEventTs <= MAX_ACTIVE_GAP_MS) {
				totalActiveMs += ts - lastEventTs;
			}
			lastEventTs = ts;
		}

		if (entry.type !== "message" || !entry.message) continue;
		const message = entry.message;

		if (message.role === "assistant" && Array.isArray(message.content)) {
			pendingCalls.clear();
			batchCursorTs = ts;
			for (const part of message.content) {
				if (part?.type === "toolCall" && typeof part.id === "string") {
					pendingCalls.set(part.id, { name: part.name || "unknown", arguments: part.arguments });
				}
			}
		} else if (message.role === "toolResult") {
			const call = pendingCalls.get(message.toolCallId);
			const toolName = message.toolName || call?.name || "unknown";
			const isError = message.isError === true;

			let durationMs;
			if (typeof message.details?.durationMs === "number" && Number.isFinite(message.details.durationMs) && message.details.durationMs >= 0) {
				durationMs = message.details.durationMs;
			} else if (ts !== undefined && batchCursorTs !== undefined && ts >= batchCursorTs) {
				durationMs = ts - batchCursorTs;
				batchCursorTs = ts;
			}

			if (durationMs === undefined) continue;
			if (durationMs > MAX_REASONABLE_CALL_MS) {
				skippedOutliers++;
				continue;
			}

			totalCalls++;
			totalToolWaitMs += durationMs;
			if (isError) {
				totalErrors++;
				totalErrorWaitMs += durationMs;
			}
			addMetric(byTool, toolName, durationMs, isError);

			const summary = summarizeArgs(toolName, call?.arguments);
			if (toolName === "bash") {
				addMetric(byBash, normalizeBashCommand(call?.arguments?.command), durationMs, isError);
			}

			slowestCalls.push({
				toolName,
				durationMs,
				isError,
				summary,
				session: basename(file),
				timestamp: ts ? new Date(ts).toISOString().slice(0, 19) : "",
			});
		}
	}
}

slowestCalls.sort((a, b) => b.durationMs - a.durationMs);
const topTools = summarizeGroup(byTool).slice(0, top);
const topBash = summarizeGroup(byBash).slice(0, top);
const topSlowest = slowestCalls.slice(0, top);
const toolWaitShare = totalActiveMs > 0 ? totalToolWaitMs / totalActiveMs : 0;

if (json) {
	console.log(JSON.stringify({
		sessionsDirectory,
		scope: allRepos ? "all" : cwdFilter,
		days,
		sessionsScanned: matchedSessions,
		totalCalls,
		totalErrors,
		skippedOutliers,
		totalActiveMs,
		totalToolWaitMs,
		totalErrorWaitMs,
		toolWaitShare,
		byTool: topTools,
		byBash: topBash,
		slowestCalls: topSlowest,
	}, null, 2));
} else {
	console.log(`Scope: ${allRepos ? "all repositories" : cwdFilter} (last ${days} days, ${matchedSessions} sessions)`);
	console.log(`Tool wait: ${formatMs(totalToolWaitMs)} across ${totalCalls} calls (${(toolWaitShare * 100).toFixed(1)}% of ${formatMs(totalActiveMs)} active time)`);
	console.log(`Error wait: ${formatMs(totalErrorWaitMs)} across ${totalErrors} failed calls${skippedOutliers ? ` (${skippedOutliers} >1h idle outliers skipped)` : ""}`);

	console.log("\nTop tools by total wait:");
	console.log("tool\tcalls\terrors\ttotal\tp50\tp95\tmax");
	for (const row of topTools) {
		console.log(`${row.name}\t${row.calls}\t${row.errors}\t${formatMs(row.totalMs)}\t${formatMs(row.p50Ms)}\t${formatMs(row.p95Ms)}\t${formatMs(row.maxMs)}`);
	}

	if (topBash.length > 0) {
		console.log("\nTop bash command groups by total wait:");
		console.log("command\tcalls\terrors\ttotal\tp50\tp95\tmax");
		for (const row of topBash) {
			console.log(`${row.name}\t${row.calls}\t${row.errors}\t${formatMs(row.totalMs)}\t${formatMs(row.p50Ms)}\t${formatMs(row.p95Ms)}\t${formatMs(row.maxMs)}`);
		}
	}

	if (topSlowest.length > 0) {
		console.log(`\nSlowest ${topSlowest.length} individual calls:`);
		console.log("duration\ttool\terror\tsummary");
		for (const call of topSlowest) {
			console.log(`${formatMs(call.durationMs)}\t${call.toolName}\t${call.isError ? "yes" : "no"}\t${call.summary || "-"}`);
		}
	}
}
