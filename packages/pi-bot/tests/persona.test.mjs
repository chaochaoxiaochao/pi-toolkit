// The user's three files, and what 0.1.0 leaves behind.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Ledger } from "../service/ledger.mjs";
import { Persona } from "../service/persona.mjs";
import { world } from "./world.mjs";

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

test("a ledger of 0.1.0 gets its new columns; rules and unsaid messages move, terminals of the bot close", async (t) => {
	const { service, dispatch } = await world(t), id = await dispatch("big", { steps: ["a"] }), { db } = service;
	const main = db.insert("agents", { role: "main", session_id: "m", token: "m", pane_id: "p1", created_at: 1 }), talk = db.insert("agents", { role: "conversation", task_id: id, session_id: "c", token: "c", created_at: 1 });
	db.insert("rules", { text: "旧规则", created_at: 1 });
	db.insert("outbox", { agent_id: main, kind: "said", text: "还没说到", state: "sent", dedupe: "said-1", created_at: 1 });
	db.insert("outbox", { agent_id: talk, kind: "wake", text: "汇报", task_id: id, created_at: 2 });
	const closed = [], partners = db.get("SELECT COUNT(*) AS n FROM agents WHERE role='partner'").n;
	service.herdr.closePane = async (pane) => { closed.push(pane); };
	await service.leaveTerminals();
	await service.leaveTerminals();
	assert.deepEqual(closed, ["p1"]);
	assert.deepEqual(db.all("SELECT for_task, kind, text, state FROM messages ORDER BY id").map((row) => ({ ...row })), [{ for_task: null, kind: "said", text: "还没说到", state: "pending" }, { for_task: id, kind: "wake", text: "汇报", state: "pending" }]);
	assert.equal(service.persona.read("USER.md").match(/旧规则/g).length, 1);
	assert.equal(db.get("SELECT COUNT(*) AS n FROM agents").n, partners);

	const file = join(service.home, "old.db"), old = new Ledger(file);
	old.db.exec("ALTER TABLE tasks DROP COLUMN dir; ALTER TABLE tasks DROP COLUMN review; ALTER TABLE tasks DROP COLUMN conversation; ALTER TABLE agents DROP COLUMN model");
	old.close();
	const now = new Ledger(file);
	assert.equal(now.get("SELECT COUNT(dir) + COUNT(review) + COUNT(conversation) AS n FROM tasks").n, 0);
	now.close();
});
