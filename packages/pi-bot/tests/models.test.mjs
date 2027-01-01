import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Choices, levelsOf } from "../service/models.mjs";
import { world } from "./world.mjs";

const MODELS = [
	{ provider: "codex", id: "sol", name: "Sol", reasoning: true, contextWindow: 500_000, type: "chat", thinkingLevelMap: { off: null, minimal: "low", low: "low", xhigh: "xhigh", max: "max" } },
	{ provider: "agy", id: "neon", name: "Neon", reasoning: true, contextWindow: 1_000_000, thinkingLevelMap: { off: null, minimal: null } },
	{ provider: "codex", id: "judge", name: "Judge", type: "classifier", contextWindow: 1000 },
];
async function ready(t) {
	const w = await world(t), set = [];
	w.service.pi = { models: { getAllAvailable: async () => MODELS, getProvider: (id) => ({ name: id.toUpperCase() }), getModel: (provider, id) => MODELS.find((m) => m.provider === provider && m.id === id) }, usesOwnTools: (name) => name.startsWith("agy/"), defaultModel: () => "agy/neon", defaultThinking: () => "high" };
	w.service.config.bot = { model: "codex/sol", thinking: "medium" };
	w.service.bot.setModel = async (choice) => { set.push(choice); };
	return { ...w, set, row: (id) => w.service.task(id), agent: (id) => w.service.partner(w.service.task(id)) };
}

test("the list has what can talk, each with its own levels", async (t) => {
	const { service } = await ready(t), { models, bot, tasks, pi } = await service.phone("model.list", {});
	assert.deepEqual(models.map(({ model, provider, levels, own }) => [model, provider, levels.join(), own]), [["codex/sol", "CODEX", "low,medium,high,xhigh,max", false], ["agy/neon", "AGY", "low,medium,high", true]]);
	assert.deepEqual([bot, tasks, pi], [{ model: "codex/sol", thinking: "medium" }, null, { model: "agy/neon", modelName: "Neon", thinking: "high" }]);
	assert.deepEqual(levelsOf({ reasoning: false }), ["off"]);
});

test("a choice for the bot stays; one it cannot use is refused", async (t) => {
	const { service, set } = await ready(t), file = join(service.home, "models.json");
	await service.phone("model.set", { of: "bot", model: "codex/sol", thinking: "high" });
	assert.deepEqual([set, service.config.bot, new Choices(file).bot], [[{ model: "codex/sol", thinking: "high" }], { model: "codex/sol", thinking: "high" }, { model: "codex/sol", thinking: "high" }]);
	await assert.rejects(service.phone("model.set", { of: "bot", model: "agy/neon", thinking: "high" }), /不能当 Bot/);
	for (const bad of [{ model: "codex/judge", thinking: "off" }, { model: "codex/sol", thinking: "off" }, { model: null }]) await assert.rejects(service.phone("model.set", { of: "bot", ...bad }), /没有这个模型/);
	assert.equal(set.length, 1);
});

test("the choice for new tasks counts for new ones only, and not when the user named a model", async (t) => {
	const { service, dispatch, put, row } = await ready(t), old = await dispatch("A");
	await service.phone("model.set", { of: "tasks", model: "codex/sol", thinking: "max" });
	const b = await dispatch("B"), c = await dispatch("C", { model: "agy/neon" });
	assert.deepEqual([old, b, c].map((id) => [row(id).model, row(id).thinking]), [[null, null], ["codex/sol", "max"], ["agy/neon", null]]);
	put(old, "done"); put(b, "done");
	const next = async (id) => row((await service.phone("task.message", { id, text: "再改" })).task);
	assert.deepEqual([(await next(old)).model, (await next(b)).thinking], [null, "max"], "what goes on keeps its own");
	await service.phone("model.set", { of: "tasks", model: null });
	assert.equal(row(await dispatch("D")).model, null);
	assert.ok(existsSync(join(service.home, "models.json")));
});

test("a task changes its model once, whenever its session can", async (t) => {
	const { service, dispatch, row, agent } = await ready(t), id = await dispatch("A"), told = [];
	await service.phone("model.set", { of: id, model: "codex/sol", thinking: "low" });
	assert.deepEqual([row(id).model, agent(id).want], ["codex/sol", null], "not started yet: it starts with it");
	service.db.update("agents", agent(id).id, { started: 1, model: "agy/neon" });
	await service.phone("model.set", { of: id, model: "codex/sol", thinking: "high" });
	const view = () => service.taskView(row(id));
	assert.deepEqual([view().modelName, view().nextModel], ["Neon", { model: "codex/sol", thinking: "high", modelName: "Sol" }]);
	const peer = { notify: (method, params) => told.push([method, params]), socket: { destroy() {} } };
	assert.deepEqual(service.hello(agent(id), { sessionFile: "f", sessionId: "s", idle: true, model: "agy/neon" }, peer).model, { model: "codex/sol", thinking: "high" }, "closed meanwhile: it hears when it is back");
	await service.phone("model.set", { of: id, model: "codex/sol", thinking: "max" });
	assert.deepEqual(told.at(-1), ["model", { model: "codex/sol", thinking: "max" }]);
	await service.fromAgent(agent(id), "switched", { wanted: { model: "codex/sol", thinking: "high" }, ok: true, thinking: "high" });
	assert.equal(view().nextModel.thinking, "max", "the newer choice still waits");
	await service.fromAgent(agent(id), "switched", { wanted: { model: "codex/sol", thinking: "max" }, ok: true, thinking: "max" });
	assert.deepEqual([view().model, view().thinking, view().nextModel], ["codex/sol", "max", null]);
	await service.fromAgent(agent(id), "activity", { model: "agy/neon" });
	assert.equal(view().model, "agy/neon", "changed in the terminal");
	const reads = await dispatch("B", { readonly: true });
	await service.phone("model.set", { of: reads, model: "agy/neon", thinking: "high" });
	assert.equal(row(reads).model, "agy/neon", "reading only is no reason for another model");
});
