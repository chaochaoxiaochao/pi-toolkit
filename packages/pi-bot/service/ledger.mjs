// The ledger. Only the bot service opens this file for writing.
import { chmodSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const VERSION = 3;
const SCHEMA = `
CREATE TABLE projects(name TEXT PRIMARY KEY, dir TEXT NOT NULL, store TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', check_cmd TEXT, setup_cmd TEXT, check_by TEXT, check_since TEXT, base TEXT NOT NULL, workspace_id TEXT, memory TEXT NOT NULL DEFAULT '[]');
CREATE TABLE tasks(
	id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER, title TEXT NOT NULL, goal TEXT NOT NULL, status TEXT NOT NULL, project TEXT NOT NULL, store TEXT, dir TEXT,
	branch TEXT, worktree TEXT, base_commit TEXT, merged_commit TEXT, readonly INTEGER NOT NULL DEFAULT 0, review INTEGER NOT NULL DEFAULT 0, model TEXT,
	plan TEXT NOT NULL DEFAULT '[]', plan_at INTEGER NOT NULL DEFAULT 0, worked INTEGER NOT NULL DEFAULT 0, since INTEGER, fresh INTEGER NOT NULL DEFAULT 0,
	returns INTEGER NOT NULL DEFAULT 0, return_limit INTEGER NOT NULL DEFAULT 3, auto_returns INTEGER NOT NULL DEFAULT 0, round_at INTEGER NOT NULL, notice TEXT,
	merge_requested INTEGER, merging TEXT, check_cmd TEXT, diff TEXT NOT NULL DEFAULT '{"files":0,"added":0,"removed":0}', queued_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE agents(
	id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, session_id TEXT NOT NULL, session_file TEXT, workspace_id TEXT, pane_id TEXT, token TEXT NOT NULL UNIQUE,
	state TEXT NOT NULL DEFAULT 'closed', started INTEGER NOT NULL DEFAULT 0, model TEXT, context INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE reports(
	id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, agent_id INTEGER NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
	kind TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '{}', shown_at INTEGER, outcome TEXT, created_at INTEGER NOT NULL);
CREATE TABLE decisions(
	id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER, kind TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', recommended TEXT,
	reason TEXT, status TEXT NOT NULL, answer TEXT, source TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, answered_at INTEGER);
CREATE TABLE says(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, dedupe TEXT UNIQUE, at INTEGER NOT NULL);
CREATE TABLE schedules(
	id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL UNIQUE, when_text TEXT NOT NULL, script TEXT NOT NULL, prompt TEXT NOT NULL, project TEXT,
	enabled INTEGER NOT NULL DEFAULT 1, next_run_at INTEGER NOT NULL, last TEXT);
CREATE TABLE outbox(
	id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, words TEXT, task_id INTEGER,
	state TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
CREATE TABLE messages(
	id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, text TEXT NOT NULL, project TEXT, about TEXT, origin INTEGER, task_id INTEGER, report_id INTEGER, moved INTEGER NOT NULL DEFAULT 0,
	state TEXT NOT NULL DEFAULT 'pending', dedupe TEXT UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE routes(message INTEGER NOT NULL, task_id INTEGER NOT NULL, how TEXT NOT NULL, made INTEGER NOT NULL DEFAULT 0, outbox_id INTEGER, PRIMARY KEY(message, task_id));
CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, task_id INTEGER, decision_id INTEGER, data TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL);
CREATE TABLE calls(key TEXT PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE leftovers(pane_id TEXT PRIMARY KEY);
`;
const versionOf = (db) => db.prepare("PRAGMA user_version").get().user_version;
const holds = (db, table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);

/**
 * Puts the files of 0.2.0 and earlier aside. The ledger moves last, so a crash in between starts over.
 * Returns where the old ledger is, also after an earlier, unfinished try.
 */
function setAside(path) {
	const home = dirname(path), backup = join(home, "backup-0.2"), kept = join(backup, "ledger.db");
	if (existsSync(path)) {
		const db = new DatabaseSync(path);
		const old = versionOf(db) === 0 && holds(db, "tasks");
		if (old) db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
		db.close();
		if (old) {
			mkdirSync(backup, { recursive: true, mode: 0o700 });
			// The numbers of tasks start again, so an old report file must not lie where a new task looks.
			if (existsSync(join(home, "tasks")) && !existsSync(join(backup, "tasks"))) renameSync(join(home, "tasks"), join(backup, "tasks"));
			for (const name of ["conversations.db", "ledger.db"]) for (const end of ["-wal", "-shm", ""]) if (existsSync(join(home, name + end))) renameSync(join(home, name + end), join(backup, name + end));
		}
	}
	return existsSync(kept) ? kept : undefined;
}

export class Ledger {
	constructor(path) {
		const old = setAside(path);
		this.db = new DatabaseSync(path);
		chmodSync(path, 0o600);
		this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
		this.statements = new Map();
		this.depth = 0;
		const version = versionOf(this.db);
		if (version > VERSION) throw new Error(`${path} 是更新的版本写的，先更新 pi-bot`);
		if (version < VERSION) this.tx(() => {
			this.db.exec(SCHEMA);
			if (old) this.bringOver(old);
			this.db.exec(`PRAGMA user_version=${VERSION}`);
		});
		// Later additions. An earlier service does not mind them, so the version stays.
		for (const [table, column] of [["tasks", "thinking"], ["agents", "thinking"], ["agents", "want"]]) if (!this.db.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
	}
	/** Projects and schedules stay. Tasks and conversations start afresh; the old terminals get closed. */
	bringOver(path) {
		const old = new DatabaseSync(path, { readOnly: true });
		try {
			const copy = (table, columns, where = "") => { for (const row of old.prepare(`SELECT ${columns} FROM ${table} ${where}`).all()) this.insert(table, row); };
			copy("projects", "name, dir, store, aliases, check_cmd, setup_cmd, check_by, check_since, base");
			copy("schedules", "title, when_text, script, prompt, project, enabled, next_run_at, last");
			for (const { pane_id } of old.prepare("SELECT DISTINCT pane_id FROM agents WHERE pane_id IS NOT NULL").all()) this.insert("leftovers", { pane_id });
		} finally { old.close(); }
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
