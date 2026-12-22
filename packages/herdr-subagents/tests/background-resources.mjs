import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerHerdrSubagents } from "../extensions/herdr-subagents.ts";
import { findRunDirectory } from "../src/run-locator.ts";
import { batchFixture } from "./fixtures/herdr.mjs";
import { waitFor } from "./wait-for.mjs";

process.env.HERDR_ENV = "1";
process.env.HERDR_WORKSPACE_ID = "background-resource-test";
delete process.env.PI_HERDR_SUBAGENTS_CHILD;

const fixture = batchFixture();
const handlers = new Map();
const tools = new Map();
const messages = [];
const skillDirectory = join(fixture.root, "live-skill");
mkdirSync(skillDirectory, { recursive: true });
writeFileSync(join(skillDirectory, "SKILL.md"), "---\nname: live-skill\ndescription: fixture\n---\n");
const configurationPaths = {
	globalConfig: join(fixture.root, "global-config.json"),
	projectConfig: join(fixture.root, "absent-project.json"),
	globalAgents: join(fixture.root, "absent-global-agents"),
	projectAgents: join(fixture.root, "absent-project-agents"),
};
writeFileSync(configurationPaths.globalConfig, JSON.stringify({ personas: { explorer: { skills: ["live-skill"] } } }));

let discoveryMode = "success";
let discoveryStarted = Promise.withResolvers();
let releaseDiscovery = Promise.withResolvers();
let observedDiscovery;
const catalog = {
	packages: [],
	extensions: [],
	skills: [{
		kind: "skill", id: "live-skill", canonicalId: "live-skill", path: skillDirectory,
		enabled: true, source: skillDirectory, scope: "user", origin: "top-level",
	}],
	packageSkills: [], prompts: [], themes: [], installFailures: [],
};
const providerExtensionPath = join(fixture.root, "provider-instructions.ts");
const providerExtensionSymlink = join(fixture.root, "provider-instructions-link.ts");
writeFileSync(providerExtensionPath, "export default function () {}\n");
symlinkSync(providerExtensionPath, providerExtensionSymlink);
const pi = {
	on(name, handler) {
		const list = handlers.get(name) ?? [];
		list.push(handler);
		handlers.set(name, list);
		return () => {};
	},
	events: {
		emit(name, payload) {
			if (name === "provider-instructions:extension-request") {
				payload.add("");
				payload.add("   ");
				payload.add(null);
				payload.add(providerExtensionPath);
				payload.add(providerExtensionPath);
				payload.add(providerExtensionSymlink);
			}
		},
	},
	registerTool(tool) { tools.set(tool.name, tool); },
	registerCommand() {},
	getCommands() { return [{ name: "skill:live-skill", source: "skill", sourceInfo: { path: skillDirectory } }]; },
	sendMessage(message, options) { messages.push({ message, options }); },
};
registerHerdrSubagents(pi, {
	herdr: fixture.herdr,
	configurationCwd: fixture.root,
	configurationPaths,
	async discoverParentResources(options) {
		observedDiscovery = options;
		if (discoveryMode === "blocked") {
			discoveryStarted.resolve();
			await releaseDiscovery.promise;
		}
		return catalog;
	},
});
const sessionManager = { getSessionId: () => "background-resource-session" };
const ctx = {
	cwd: fixture.root,
	mode: "rpc",
	isIdle: () => false,
	isProjectTrusted: () => false,
	sessionManager,
	ui: { notify() {}, setWidget() {} },
};
const emit = async (name, event = {}) => {
	let result;
	for (const handler of handlers.get(name) ?? []) {
		const value = await handler(event, ctx);
		if (value !== undefined) result = value;
	}
	return result;
};

try {
	await emit("session_start");
	const tool = tools.get("herdr_subagents");
	assert.ok(tool);
	const started = await tool.execute("resource-background", {
		background: true,
		tasks: [{ name: "inspect", prompt: "inspect", agent: "explorer" }],
	}, undefined, undefined, ctx);
	assert.equal(started.isError, undefined, started.content?.[0]?.text);
	assert.equal(started.details.status, "running");
	assert.equal(observedDiscovery.projectTrusted, false);
	assert.deepEqual(observedDiscovery.liveSkills, [{ name: "live-skill", path: skillDirectory }]);
	const recordDirectory = await findRunDirectory(join(fixture.root, ".pi", "herdr-subagents", "runs"), started.details.runId);
	assert.ok(recordDirectory);
	await waitFor(() => fixture.calls.some(([method]) => method === "startAgent"), "background child startup");
	const taskDirectory = join(recordDirectory, "tasks", readdirSync(join(recordDirectory, "tasks"))[0]);
	const task = JSON.parse(readFileSync(join(taskDirectory, "task.json"), "utf8"));
	assert.equal(task.projectTrusted, false);
	assert.equal(task.loadout.projectTrusted, false);
	assert.deepEqual(task.loadout.selections, { packages: [], extensions: [], skills: ["live-skill"] });
	assert.deepEqual(task.skills, [skillDirectory]);
	const startAgent = fixture.calls.find(([method]) => method === "startAgent");
	assert.ok(startAgent[1].args.includes("--no-approve"));
	assert.ok(startAgent[1].args.includes(skillDirectory));
	const extensionPairs = startAgent[1].args.reduce((acc, arg, index, list) => {
		if (arg === "--extension" && index + 1 < list.length) acc.push(list[index + 1]);
		return acc;
	}, []);
	assert.equal(
		extensionPairs.filter((value) => value === providerExtensionPath || value === providerExtensionSymlink).length,
		1,
		"provider-instructions extension must be forwarded once with --extension even when emitted via duplicate or symlink paths",
	);
	assert.equal(extensionPairs.includes(""), false, "blank extension paths must be ignored");
	await waitFor(() => JSON.parse(readFileSync(join(recordDirectory, "run.json"), "utf8")).status === "completed", "background run completion");
	const completion = await waitFor(() => emit("turn_end", { outcome: "completed", entries: [] }), "background completion delivery");
	assert.equal(completion.entries[0].customType, "herdr-subagents-run");
	assert.equal(messages.length, 0);

	const runsDirectory = join(fixture.root, ".pi", "herdr-subagents", "runs");
	const runCount = existsSync(runsDirectory) ? readdirSync(runsDirectory).length : 0;
	discoveryMode = "blocked";
	discoveryStarted = Promise.withResolvers();
	releaseDiscovery = Promise.withResolvers();
	const controller = new AbortController();
	const aborted = tool.execute("resource-abort", {
		background: true,
		tasks: [{ name: "abort", prompt: "abort", agent: "explorer" }],
	}, controller.signal, undefined, ctx);
	await discoveryStarted.promise;
	controller.abort(new Error("cancel before resource discovery completed"));
	releaseDiscovery.resolve();
	const abortedResult = await aborted;
	assert.equal(abortedResult.isError, true);
	assert.equal(abortedResult.details.background, undefined);
	assert.equal(readdirSync(runsDirectory).length, runCount, "pre-acceptance resource abort must not create a durable run");
	assert.equal(await emit("turn_end", { outcome: "completed", entries: [] }), undefined);
	console.log("PASS background parent resources: live Skills, trust, durable acceptance and preflight abort isolation");
} finally {
	releaseDiscovery.resolve();
	await emit("session_shutdown");
	fixture.close();
}
