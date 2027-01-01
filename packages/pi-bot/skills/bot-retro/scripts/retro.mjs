#!/usr/bin/env node
// Counts what went wrong between the user, the bot and its agents, or prints one task from start to end. Reads only.
// Usage: retro.mjs [--days N] [--task ID|TITLE] [--home DIR] [--json]
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

let days = 30, wanted, home = join(homedir(), ".pi", "agent", "pi-bot"), json = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
	const value = () => { if (args[i + 1] === undefined) throw new Error(`${args[i]} needs a value`); return args[++i]; };
	if (args[i] === "--days") days = Number(value());
	else if (args[i] === "--task") wanted = value();
	else if (args[i] === "--home") home = value();
	else if (args[i] === "--json") json = true;
	else { console.log("Usage: retro.mjs [--days N] [--task ID|TITLE] [--home DIR] [--json]"); process.exit(["-h", "--help"].includes(args[i]) ? 0 : 1); }
}
if (!(days > 0)) throw new Error("--days needs a positive number");
const since = Date.now() - days * 86_400_000;
const open = (name) => existsSync(join(home, name)) ? new DatabaseSync(join(home, name), { readOnly: true }) : undefined;
const ledger = open("ledger.db"), talk = open("conversations.db");
if (!ledger) throw new Error(`No ledger in ${home}`);
const all = (sql, ...values) => ledger.prepare(sql).all(...values);
const lines = (file) => existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
const time = (at) => new Date(at).toLocaleString("sv");

const versions = lines(join(home, "prompts", "log.jsonl"));
const versionAt = (at) => versions.findLast((item) => item.at <= at)?.version ?? "unknown";

// A task that went on is several rows; for the user it is one thing.
const rows = all("SELECT * FROM tasks ORDER BY id"), groups = new Map();
const first = (row) => { while (row.parent_id) { const older = rows.find(({ id }) => id === row.parent_id); if (!older) break; row = older; } return row.id; };
for (const row of rows) { const id = first(row); groups.set(id, [...groups.get(id) ?? [], row]); }

function session(ids) {
	const sum = { files: [], calls: 0, errors: 0, repeated: 0, output: 0, uncached: 0, peak: 0 };
	for (const agent of all(`SELECT * FROM agents WHERE task_id IN (${ids.map(() => "?").join()}) AND session_file IS NOT NULL`, ...ids)) {
		sum.files.push(agent.session_file);
		const seen = new Map();
		for (const { timestamp, message } of lines(agent.session_file)) {
			// A session that went on in a copy still holds what was there before.
			if (!message || Date.parse(timestamp) < agent.created_at) continue;
			if (message.role === "toolResult" && message.isError) sum.errors++;
			if (message.role !== "assistant") continue;
			for (const part of message.content ?? []) if (part.type === "toolCall" || part.acp) {
				// A model with tools of its own (pi-acp) leaves a marked text for each, with its result.
				sum.calls++;
				if (part.acp?.status === "failed") sum.errors++;
				const key = part.acp ? `${part.acp.title}\0${part.acp.command ?? ""}` : part.name + JSON.stringify(part.arguments);
				if (seen.has(key)) sum.repeated++;
				seen.set(key, true);
			}
			const usage = message.usage ?? {};
			sum.output += usage.output ?? 0; sum.uncached += usage.input ?? 0; sum.peak = Math.max(sum.peak, usage.totalTokens ?? 0);
		}
	}
	return sum;
}

function look(group) {
	const ids = group.map(({ id }) => id), marks = ids.map(() => "?").join(), newest = group.at(-1);
	const count = (sql) => all(sql.replace("IN ids", `IN (${marks})`), ...ids)[0].n;
	const reports = all(`SELECT payload FROM reports WHERE kind='report' AND task_id IN (${marks})`, ...ids).map((row) => JSON.parse(row.payload));
	return {
		id: newest.id, ids, title: newest.title, project: newest.project || null, status: newest.status, at: group[0].created_at, version: versionAt(group[0].created_at),
		rounds: group.length, minutes: Math.round(group.reduce((sum, row) => sum + row.worked, 0) / 6000) / 10,
		returned: count("SELECT COUNT(*) AS n FROM outbox WHERE task_id IN ids AND text LIKE '退回：%'"),
		asked: count("SELECT COUNT(*) AS n FROM decisions WHERE task_id IN ids AND kind='choice' AND json_extract(source,'$.type') IS NULL"),
		modelErrors: count("SELECT COUNT(*) AS n FROM decisions WHERE task_id IN ids AND json_extract(source,'$.type')='error'"),
		held: count("SELECT COUNT(*) AS n FROM decisions WHERE task_id IN ids AND kind='confirm'"),
		moved: count("SELECT COUNT(*) AS n FROM says WHERE task_id IN ids AND kind='event' AND text LIKE '这句不算这件事的：%'"),
		stuck: count("SELECT COUNT(*) AS n FROM events WHERE task_id IN ids AND json_extract(data,'$.status')='unconfirmed'"),
		unfinished: reports.filter(({ status }) => status !== "done").length, reports: reports.length,
		...session(ids),
	};
}

/** The bot's own answers: which tools it called, what they refused, and what each answer cost. */
function bot() {
	const sum = { answers: 0, output: 0, uncached: 0, peak: 0, tools: {}, refused: [] };
	for (const { record } of talk?.prepare("SELECT record FROM entries ORDER BY id").all() ?? []) for (const message of JSON.parse(record).model ?? []) {
		if (message.timestamp < since) continue;
		if (message.role === "assistant") {
			sum.answers++;
			const usage = message.usage ?? {};
			sum.output += usage.output ?? 0; sum.uncached += usage.input ?? 0; sum.peak = Math.max(sum.peak, usage.totalTokens ?? 0);
			for (const part of message.content ?? []) if (part.type === "toolCall") sum.tools[part.name] = (sum.tools[part.name] ?? 0) + 1;
		} else if (message.role === "toolResult" && message.isError) sum.refused.push({ at: message.timestamp, tool: message.toolName, text: message.content.map((part) => part.text ?? "").join(" ").slice(0, 200) });
	}
	return sum;
}

/** Everything that was said about a task, oldest first. */
function story(task) {
	const marks = task.ids.map(() => "?").join(), of = (table) => all(`SELECT * FROM ${table} WHERE task_id IN (${marks})`, ...task.ids);
	return [
		...of("says").map((row) => ({ at: row.at, who: { user: "user", event: "event", plan: "agent plan" }[row.kind] ?? "agent", text: row.text })),
		...of("outbox").map((row) => ({ at: row.created_at, who: row.words === null ? "to agent" : "user to agent", text: row.text + (row.state === "done" ? "" : ` [${row.state}]`) })),
		...of("reports").filter((row) => row.kind === "report").map((row) => { const { status, headline, summary, verification, deviations } = JSON.parse(row.payload); return { at: row.created_at, who: "agent report", text: [`${status}: ${headline ?? ""}`, summary, verification && `verified: ${verification}`, deviations && `differs: ${deviations}`].filter(Boolean).join("\n") }; }),
		...of("decisions").map((row) => ({ at: row.created_at, who: `card ${row.kind}`, text: `${row.question}\nwhy: ${row.reason ?? ""}\nanswer: ${JSON.parse(row.options).find((option) => option.id === row.answer)?.label ?? row.answer ?? "(open)"}` })),
	].sort((a, b) => a.at - b.at);
}

const tasks = [...groups.values()].filter((group) => wanted !== undefined || group.at(-1).updated_at >= since).map(look);
if (wanted !== undefined) {
	const task = tasks.find(({ ids }) => ids.includes(Number(wanted))) ?? tasks.findLast(({ title }) => title.includes(wanted));
	if (!task) throw new Error(`No task ${wanted}. A deleted task leaves nothing behind.`);
	const said = story(task);
	if (json) console.log(JSON.stringify({ task, story: said }, null, 1));
	else {
		console.log(`# ${task.title} (#${task.ids.join(" #")}), ${task.status}, prompts ${task.version}\nsession: ${task.files.join(", ") || "none"}\n`);
		for (const item of said) console.log(`[${time(item.at)}] ${item.who}\n${item.text.slice(0, 3000)}\n`);
	}
} else {
	// What went wrong first: these are the ones worth reading.
	const trouble = (task) => 3 * task.moved + 3 * task.stuck + 2 * task.returned + 2 * task.unfinished + task.asked + (task.status === "stopped" ? 2 : 0) + Math.min(3, task.errors / 3);
	tasks.sort((a, b) => trouble(b) - trouble(a));
	const own = bot();
	if (json) console.log(JSON.stringify({ since, versions, tasks, bot: own }, null, 1));
	else {
		console.log(`Last ${days} days: ${tasks.length} tasks. Bot: ${own.answers} answers, peak context ${own.peak}, ${own.uncached} uncached input and ${own.output} output tokens.`);
		console.log(`Bot tools: ${Object.entries(own.tools).map(([name, n]) => `${name} ${n}`).join(", ") || "none"}`);
		for (const item of own.refused) console.log(`  refused ${time(item.at)} ${item.tool}: ${item.text}`);
		console.log("\n| # | task | status | rounds | returned | asked | moved | stuck | unfinished | held | tool errors | repeated calls | min | peak context | prompts |\n|" + "---|".repeat(15));
		for (const t of tasks) console.log(`| ${t.id} | ${t.title} | ${t.status} | ${t.rounds} | ${t.returned} | ${t.asked} | ${t.moved} | ${t.stuck} | ${t.unfinished} | ${t.held} | ${t.errors}/${t.calls} | ${t.repeated} | ${t.minutes} | ${t.peak} | ${t.version} |`);
		const by = Map.groupBy(tasks, ({ version }) => version), mean = (list, key) => (list.reduce((sum, task) => sum + task[key], 0) / list.length).toFixed(2);
		console.log("\n| prompts | since | tasks | returned per task | asked per task | moved per task | stuck per task | min per task |\n|" + "---|".repeat(8));
		for (const [version, list] of by) console.log(`| ${version} | ${versions.find((item) => item.version === version) ? time(versions.find((item) => item.version === version).at) : "-"} | ${list.length} | ${["returned", "asked", "moved", "stuck", "minutes"].map((key) => mean(list, key)).join(" | ")} |`);
	}
}
