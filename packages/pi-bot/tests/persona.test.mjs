// The user's three files, and what an earlier version leaves behind.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Ledger } from "../service/ledger.mjs";
import { Persona } from "../service/persona.mjs";

test("files are made once, kept, and saved only when nobody changed them meanwhile", (t) => {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-persona-")), persona = new Persona(home);
	t.after(() => rmSync(home, { recursive: true }));
	assert.match(persona.read("SOUL.md"), /说人话/);
	persona.save({ name: "SOUL.md", text: "mine\n" });
	assert.equal(new Persona(home).read("SOUL.md"), "mine\n", "an update does not overwrite");
	writeFileSync(join(persona.dir, "SOUL.md"), "on the computer\n");
	assert.throws(() => persona.save({ name: "SOUL.md", text: "x", before: "mine\n" }), /刚改过/);
	for (const name of ["../x", "ledger.db", undefined]) assert.throws(() => persona.save({ name, text: "x" }), /没有文件/);
	persona.remember("用两格\n缩进");
	persona.remember("用两格\n缩进");
	assert.equal(persona.read("USER.md").match(/- 用两格 缩进\n/g).length, 1);
});

test("what the user taught is one line each, can be forgotten, and the way of talking is one line of the file", (t) => {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-persona-")), persona = new Persona(home);
	t.after(() => rmSync(home, { recursive: true }));
	persona.remember("叫我老马");
	persona.remember("结论先说");
	assert.deepEqual(persona.memory(), ["叫我老马", "结论先说"]);
	persona.forget("叫我老马");
	persona.forget("没有这条");
	assert.deepEqual(persona.memory(), ["结论先说"]);
	assert.equal(persona.tone(), "短句");
	persona.save({ name: "SOUL.md", text: "# 我自己写的\n" });
	assert.equal(persona.tone(), null);
	persona.setTone("活泼");
	persona.setTone("详细点");
	assert.equal(persona.tone(), "详细点");
	assert.match(persona.read("SOUL.md"), /^# 我自己写的\n- 说话方式：详细点/);
	assert.throws(() => persona.setTone("凶"), /没有说话方式/);
});

test("the ledger of an earlier version is put aside once, also after a crash in between; its terminals get closed", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-ledger-")), file = join(home, "ledger.db");
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const old = new DatabaseSync(file);
	old.exec(`CREATE TABLE projects(name TEXT, dir TEXT, store TEXT, aliases TEXT, check_cmd TEXT, setup_cmd TEXT, check_by TEXT, check_since TEXT, base TEXT); CREATE TABLE tasks(id INTEGER); CREATE TABLE agents(pane_id TEXT);
		CREATE TABLE schedules(title TEXT, when_text TEXT, script TEXT, prompt TEXT, project TEXT, enabled INTEGER, next_run_at INTEGER, last TEXT);
		INSERT INTO projects VALUES('shop','/s','/s/.git','[]',NULL,NULL,NULL,NULL,'main'); INSERT INTO agents VALUES('w1:p1'),(NULL),('w1:p1')`);
	old.close();
	mkdirSync(join(home, "tasks", "1", "attempts", "1"), { recursive: true });
	writeFileSync(join(home, "tasks", "1", "attempts", "1", "old.report.json"), "{}");
	// Killed after the files moved and before the new ledger was written.
	new Ledger(file).close();
	for (const end of ["", "-wal", "-shm"]) rmSync(file + end, { force: true });
	assert.ok(!existsSync(join(home, "tasks")), "no new task finds the report of an old one");
	assert.ok(existsSync(join(home, "backup-0.2", "tasks", "1", "attempts", "1", "old.report.json")));
	for (let i = 0; i < 2; i++) {
		const now = new Ledger(file);
		assert.equal(now.get("SELECT dir FROM projects").dir, "/s");
		assert.deepEqual(now.all("SELECT pane_id FROM leftovers").map((row) => row.pane_id), ["w1:p1"]);
		now.close();
	}
	const later = new DatabaseSync(file);
	later.exec("PRAGMA user_version=99");
	later.close();
	assert.throws(() => new Ledger(file), /更新的版本/);
});
