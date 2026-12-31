// The ledger. Only the bot service opens this file for writing.
import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects(name TEXT PRIMARY KEY, dir TEXT NOT NULL, store TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', check_cmd TEXT, setup_cmd TEXT, check_by TEXT, check_since TEXT, own INTEGER NOT NULL DEFAULT 1, prepared INTEGER NOT NULL DEFAULT 0, base TEXT NOT NULL, workspace_id TEXT);
CREATE TABLE IF NOT EXISTS tasks(
	id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, goal TEXT NOT NULL, status TEXT NOT NULL, project TEXT NOT NULL,
	branch TEXT, worktree TEXT, base_commit TEXT, merged_commit TEXT, readonly INTEGER NOT NULL DEFAULT 0, big INTEGER NOT NULL DEFAULT 0,
	phase INTEGER NOT NULL DEFAULT 0, returns INTEGER NOT NULL DEFAULT 0, return_limit INTEGER NOT NULL DEFAULT 3, auto_returns INTEGER NOT NULL DEFAULT 0,
	round_at INTEGER NOT NULL, model TEXT, bot TEXT NOT NULL DEFAULT 'main', notice TEXT, merge_requested INTEGER,
	diff TEXT NOT NULL DEFAULT '{"files":0,"added":0,"removed":0}', merging TEXT, check_cmd TEXT, setup INTEGER NOT NULL DEFAULT 0, queued_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
	dir TEXT, review INTEGER NOT NULL DEFAULT 0, conversation INTEGER);
CREATE TABLE IF NOT EXISTS steps(task_id INTEGER NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', result TEXT, base_commit TEXT, PRIMARY KEY(task_id, idx));
CREATE TABLE IF NOT EXISTS agents(
	id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, task_id INTEGER, phase INTEGER, session_id TEXT NOT NULL, session_file TEXT,
	workspace_id TEXT, pane_id TEXT, token TEXT NOT NULL UNIQUE, state TEXT NOT NULL DEFAULT 'closed', started INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, model TEXT);
CREATE TABLE IF NOT EXISTS reports(
	id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, agent_id INTEGER NOT NULL, phase INTEGER NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
	kind TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS decisions(
	id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER, kind TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', recommended TEXT,
	reason TEXT, by_whom TEXT NOT NULL, status TEXT NOT NULL, answer TEXT, source TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, answered_at INTEGER);
CREATE TABLE IF NOT EXISTS rules(id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS schedules(
	id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL UNIQUE, when_text TEXT NOT NULL, script TEXT NOT NULL, prompt TEXT NOT NULL, project TEXT,
	enabled INTEGER NOT NULL DEFAULT 1, next_run_at INTEGER NOT NULL, last TEXT);
CREATE TABLE IF NOT EXISTS outbox(
	id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, task_id INTEGER, report_id INTEGER,
	state TEXT NOT NULL DEFAULT 'pending', dedupe TEXT UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages(
	id INTEGER PRIMARY KEY AUTOINCREMENT, for_task INTEGER, kind TEXT NOT NULL, text TEXT NOT NULL, task_id INTEGER, report_id INTEGER,
	state TEXT NOT NULL DEFAULT 'pending', dedupe TEXT UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, task_id INTEGER, decision_id INTEGER, data TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS calls(key TEXT PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL);
`;
// Added after 0.1.0.
const ADDED = { tasks: ["dir TEXT", "review INTEGER NOT NULL DEFAULT 0", "conversation INTEGER"], agents: ["model TEXT"] };

export class Ledger {
	constructor(path) {
		this.db = new DatabaseSync(path);
		chmodSync(path, 0o600);
		this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
		this.db.exec(SCHEMA);
		for (const [table, columns] of Object.entries(ADDED)) {
			const known = new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
			for (const column of columns) if (!known.has(column.split(" ")[0])) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
		}
		this.statements = new Map();
		this.depth = 0;
	}
	sql(text) {
		let statement = this.statements.get(text);
		if (!statement) this.statements.set(text, statement = this.db.prepare(text));
		return statement;
	}
	get(text, ...args) { return this.sql(text).get(...args); }
	all(text, ...args) { return this.sql(text).all(...args); }
	run(text, ...args) { return this.sql(text).run(...args); }
	insert(table, row) {
		const keys = Object.keys(row);
		return Number(this.run(`INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`, ...Object.values(row).map(plain)).lastInsertRowid);
	}
	update(table, id, row) {
		const keys = Object.keys(row);
		this.run(`UPDATE ${table} SET ${keys.map((key) => `${key}=?`).join(",")} WHERE id=?`, ...Object.values(row).map(plain), id);
	}
	// Every state change is one synchronous transaction, so a crash never leaves half a change.
	tx(work) {
		if (this.depth) return work();
		this.db.exec("BEGIN IMMEDIATE");
		this.depth = 1;
		try {
			const result = work();
			this.db.exec("COMMIT");
			return result;
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		} finally { this.depth = 0; }
	}
	close() { this.statements.clear(); this.db.close(); }
}

function plain(value) {
	if (value === undefined) return null;
	if (typeof value === "boolean") return value ? 1 : 0;
	return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
}
