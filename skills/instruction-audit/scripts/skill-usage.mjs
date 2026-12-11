#!/usr/bin/env node
// Count how often each skill was loaded in local Pi sessions.
// A load is either an explicit /skill:<name> invocation (Pi expands it to a <skill name="..."> block in the user
// message) or a read tool call on a path ending in /<name>/SKILL.md (the model chose the skill itself).
// Usage: skill-usage.mjs [--days N] [--sessions DIR] [--json] [skill-name ...]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const args = process.argv.slice(2);
let days;
let sessionsDirectory = process.env.PI_CODING_AGENT_SESSION_DIR || join(homedir(), ".pi", "agent", "sessions");
let json = false;
const names = [];
for (let index = 0; index < args.length; index++) {
	const arg = args[index];
	if (arg === "--days") days = Number(args[++index]);
	else if (arg === "--sessions") sessionsDirectory = args[++index];
	else if (arg === "--json") json = true;
	else if (arg === "-h" || arg === "--help") {
		console.log("Usage: skill-usage.mjs [--days N] [--sessions DIR] [--json] [skill-name ...]");
		process.exit(0);
	} else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
	else names.push(arg);
}
if (days !== undefined && !(days > 0)) throw new Error("--days needs a positive number.");
const since = days === undefined ? 0 : Date.now() - days * 86_400_000;

function sessionFiles(directory) {
	const files = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) files.push(...sessionFiles(path));
		else if (entry.name.endsWith(".jsonl") && statSync(path).mtimeMs >= since) files.push(path);
	}
	return files;
}

const usage = new Map();
const record = (name, kind, file, timestamp) => {
	const entry = usage.get(name) ?? { name, explicit: 0, modelRead: 0, sessions: new Set(), last: "" };
	entry[kind]++;
	entry.sessions.add(file);
	if (timestamp && timestamp > entry.last) entry.last = timestamp;
	usage.set(name, entry);
};

const files = sessionFiles(sessionsDirectory);
for (const file of files) {
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (!line.includes("SKILL.md")) continue;
		let entry;
		try { entry = JSON.parse(line); } catch { continue; }
		const message = entry.message;
		if (entry.type !== "message" || !message || !Array.isArray(message.content) && typeof message.content !== "string") continue;
		if (entry.timestamp && Date.parse(entry.timestamp) < since) continue;
		if (message.role === "user") {
			const text = typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join("\n");
			for (const match of text.matchAll(/<skill name="([^"]+)" location="[^"]*SKILL\.md">/g)) record(match[1], "explicit", file, entry.timestamp);
		} else if (message.role === "assistant") {
			for (const part of message.content) {
				const path = part.type === "toolCall" && part.name === "read" ? part.arguments?.path : undefined;
				if (typeof path === "string" && basename(path) === "SKILL.md") record(basename(dirname(path)), "modelRead", file, entry.timestamp);
			}
		}
	}
}

const rows = [...usage.values()]
	.filter((entry) => names.length === 0 || names.includes(entry.name))
	.map((entry) => ({ name: entry.name, explicit: entry.explicit, modelRead: entry.modelRead, sessions: entry.sessions.size, last: entry.last.slice(0, 10) }))
	.sort((left, right) => right.sessions - left.sessions || left.name.localeCompare(right.name));
for (const name of names) if (!usage.has(name)) rows.push({ name, explicit: 0, modelRead: 0, sessions: 0, last: "" });

if (json) console.log(JSON.stringify({ sessionsDirectory, sessionFiles: files.length, days: days ?? null, skills: rows }, null, 2));
else {
	console.log(`${files.length} session files under ${sessionsDirectory}${days ? ` (last ${days} days)` : ""}`);
	console.log("skill\tsessions\texplicit\tmodel-read\tlast");
	for (const row of rows) console.log(`${row.name}\t${row.sessions}\t${row.explicit}\t${row.modelRead}\t${row.last || "-"}`);
}
