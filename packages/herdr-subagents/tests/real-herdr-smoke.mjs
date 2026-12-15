import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { executeHerdrSubagents } from "../src/tool.ts";
import { registerHerdrSubagents } from "../extensions/herdr-subagents.ts";
import { CliHerdrAutomation } from "../src/herdr.ts";
import { discoverParentResourceCatalog } from "../src/parent-resources.ts";
import { waitFor } from "./wait-for.mjs";
import { smokePersona } from "./real-herdr-config.mjs";
import { findRunDirectory } from "../src/run-locator.ts";

if (process.env.HERDR_ENV !== "1" || !process.env.HERDR_WORKSPACE_ID) {
	throw new Error("The real Herdr smoke test must run from a Pi session inside Herdr.");
}

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const runtimePersona = smokePersona(process.env.INIT_CWD || process.cwd(), join(packageDirectory, "agents"), process.env.HERDR_SUBAGENTS_E2E_MODEL);
const overridePackages = (process.env.HERDR_SUBAGENTS_E2E_PACKAGES ?? "").split(",").map((value) => value.trim()).filter(Boolean);
runtimePersona.packages = [...new Set([...runtimePersona.packages, ...overridePackages])];
const root = mkdtempSync(join(tmpdir(), "pi-herdr-subagents-real-"));
const herdr = new CliHerdrAutomation();
const tabIds = new Set();
const paneIds = new Set();
const trace = [];
const startedAt = performance.now();
let failed = false;
let controlledFocus;
let localPackageSource;
function record(event) {
	trace.push({ elapsedMs: Math.round(performance.now() - startedAt), ...event });
	writeFileSync(join(root, "trace.json"), JSON.stringify(trace, null, 2));
}
for (const method of ["createTab", "splitPane", "startAgent", "isTabFocused", "waitForTabUnfocused", "closeTab", "paneExists"]) {
	const original = herdr[method].bind(herdr);
	herdr[method] = async (...args) => {
		if (method === "isTabFocused" && controlledFocus && !controlledFocus.triggered && tabIds.has(args[0])) {
			const focused = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", ["tab", "focus", args[0]], { encoding: "utf8", timeout: 10_000 });
			assert.equal(focused.status, 0, focused.stderr);
			controlledFocus.triggered = true;
			record({ event: "controlled-focus", tabId: args[0], previousWorkspaceId: controlledFocus.previousWorkspaceId, previousTabId: controlledFocus.previousTabId });
		}
		record({ method, phase: "start", args: args.map((arg) => typeof arg === "object" ? { ...arg, signal: undefined } : arg) });
		try {
			const result = await original(...args);
			if (result?.tabId) tabIds.add(result.tabId);
			if (result?.paneId) paneIds.add(result.paneId);
			record({ method, phase: "end", result });
			return result;
		} catch (error) {
			record({ method, phase: "error", error: String(error), stderr: error.stderr });
			throw error;
		}
	};
}
const configurationPaths = {
	globalConfig: join(root, "global-config.json"),
	projectConfig: join(root, "project-config.json"),
	globalAgents: join(root, "global-agents"),
	projectAgents: join(root, "project-agents"),
};

function hasAssistantMessage(path) {
	return readFileSync(path, "utf8").split("\n").filter(Boolean).some((line) => {
		try { return JSON.parse(line)?.message?.role === "assistant"; }
		catch { return false; }
	});
}

function restoreTestFocus() {
	if (!controlledFocus?.triggered || controlledFocus.restored) return;
	// A tab stays selected in its workspace even while another workspace is focused.
	const caller = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", ["tab", "focus", controlledFocus.previousCallerTabId], { encoding: "utf8", timeout: 10_000 });
	assert.equal(caller.status, 0, caller.stderr);
	const restored = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", ["tab", "focus", controlledFocus.previousTabId], { encoding: "utf8", timeout: 10_000 });
	assert.equal(restored.status, 0, restored.stderr);
	const workspace = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", ["workspace", "focus", controlledFocus.previousWorkspaceId], { encoding: "utf8", timeout: 10_000 });
	assert.equal(workspace.status, 0, workspace.stderr);
	controlledFocus.restored = true;
	assertRestoredFocus();
	record({ event: "restored-focus", workspaceId: controlledFocus.previousWorkspaceId, tabId: controlledFocus.previousTabId });
}

function assertRestoredFocus() {
	const result = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", ["workspace", "list"], { encoding: "utf8", timeout: 10_000 });
	assert.equal(result.status, 0, result.stderr);
	const workspaces = JSON.parse(result.stdout).result.workspaces;
	const caller = workspaces.find((workspace) => workspace.workspace_id === process.env.HERDR_WORKSPACE_ID);
	assert.equal(caller?.active_tab_id, controlledFocus.previousCallerTabId, "The caller workspace's selected tab was not restored");
	const focused = workspaces.find((workspace) => workspace.focused);
	assert.equal(focused?.workspace_id, controlledFocus.previousWorkspaceId, "The original workspace focus was not restored");
	assert.equal(focused?.active_tab_id, controlledFocus.previousTabId, "The original tab focus was not restored");
}

async function waitForCleanup(result) {
	const signal = AbortSignal.timeout(5_000);
	await waitFor(async () => {
		const run = JSON.parse(readFileSync(join(result.recordDirectory, "run.json"), "utf8"));
		if (run.cleanupError) throw new Error(`Cleanup failed: ${run.cleanupError}`);
		const survivingPaneIds = [];
		for (const task of result.tasks) if (await herdr.paneExists(task.paneId, signal)) survivingPaneIds.push(task.paneId);
		record({ event: "cleanup-observation", run, survivingPaneIds });
		return !run.cleanupPendingTabIds?.length && survivingPaneIds.length === 0 && !existsSync(join(result.recordDirectory, ".state.lock"));
	}, `cleanup of ${result.tabId}`, 5_000);
}

async function runCase(label, names, concurrency, extraPackages = [], taskOverrides = {}) {
	const packages = [...runtimePersona.packages, ...extraPackages];
	writeFileSync(configurationPaths.globalConfig, JSON.stringify({ personas: { reviewer: {
		model: runtimePersona.model,
		thinking: runtimePersona.thinking,
		packages,
		extensions: runtimePersona.extensions,
		skills: runtimePersona.skills,
	} } }));
	if (concurrency > 1 && process.env.HERDR_SUBAGENTS_E2E_FOCUS_CLEANUP === "1") {
		const workspaces = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", ["workspace", "list"], { encoding: "utf8", timeout: 10_000 });
		assert.equal(workspaces.status, 0, workspaces.stderr);
		const listed = JSON.parse(workspaces.stdout).result.workspaces;
		const previous = listed.find((workspace) => workspace.focused);
		const caller = listed.find((workspace) => workspace.workspace_id === process.env.HERDR_WORKSPACE_ID);
		assert.ok(previous?.active_tab_id, "The focused cleanup probe needs an existing focused tab to restore");
		assert.ok(caller?.active_tab_id, "The focused cleanup probe needs the caller workspace's selected tab to restore");
		controlledFocus = { previousWorkspaceId: previous.workspace_id, previousTabId: previous.active_tab_id, previousCallerTabId: caller.active_tab_id, triggered: false, restored: false };
	}
	const response = await executeHerdrSubagents({
		label,
		concurrency,
		tasks: names.map((name) => ({
			name,
			agent: "reviewer",
			prompt: `Do not inspect files. Call subagent_report with status completed, summary '${name} completed', and result 'hello'.`,
			...taskOverrides,
		})),
	}, AbortSignal.timeout(120_000), (update) => {
		if (update.details?.tabId) tabIds.add(update.details.tabId);
		if (update.details?.cleanupError) record({ event: "cleanup-warning", details: update.details, content: update.content });
	}, { cwd: root, isProjectTrusted: () => true }, {
		agentsDirectory: join(packageDirectory, "agents"),
		configurationPaths,
		herdr,
		discoverParentResources: async (options) => {
			const parent = await discoverParentResourceCatalog(options);
			if (!localPackageSource) return parent;
			const localAgentDir = join(root, "local-catalog-agent");
			mkdirSync(localAgentDir, { recursive: true });
			writeFileSync(join(localAgentDir, "settings.json"), JSON.stringify({ packages: [localPackageSource] }));
			const local = await discoverParentResourceCatalog({ ...options, agentDir: localAgentDir });
			return {
				packages: [...parent.packages, ...local.packages],
				extensions: [...parent.extensions, ...local.extensions],
				skills: [...parent.skills, ...local.skills],
				packageSkills: [...parent.packageSkills, ...local.packageSkills],
				prompts: [...parent.prompts, ...local.prompts],
				themes: [...parent.themes, ...local.themes],
				installFailures: [...parent.installFailures, ...local.installFailures],
			};
		},
	});

	const result = response.details;
	if (result?.tabId) tabIds.add(result.tabId);
	record({ event: "case-result", label, result, run: result?.recordDirectory ? JSON.parse(readFileSync(join(result.recordDirectory, "run.json"), "utf8")) : undefined });
	assert.equal(response.isError, undefined, response.content?.[0]?.text);
	assert.equal(result.status, "completed");
	assert.equal(result.effectiveConcurrency, concurrency);
	assert.equal(result.tasks.length, names.length);
	assert.equal(new Set(result.tasks.map((task) => task.paneId)).size, names.length);

	if (controlledFocus) {
		assert.equal(controlledFocus.triggered, true, "The focus probe did not reach cleanup");
		const run = JSON.parse(readFileSync(join(result.recordDirectory, "run.json"), "utf8"));
		assert.ok(run.cleanupPendingTabIds?.includes(result.tabId), "Focused cleanup was not deferred");
		restoreTestFocus();
	}
	await waitForCleanup(result);
	if (controlledFocus) {
		assertRestoredFocus();
		console.log("PASS focused cleanup: deferred while focused, original workspace/tab focus restored, automatic cleanup observed");
	}
	for (const taskResult of result.tasks) {
		const task = JSON.parse(readFileSync(join(taskResult.recordDirectory, "task.json"), "utf8"));
		const report = JSON.parse(readFileSync(join(taskResult.recordDirectory, "report.json"), "utf8"));
		assert.equal(task.status, "completed");
		assert.deepEqual(task.loadout.selections, {
			packages,
			extensions: runtimePersona.extensions,
			skills: runtimePersona.skills,
		});
		assert.equal(task.loadout.projectTrusted, true);
		assert.ok(task.extensions.every((path) => path.startsWith("/")), "Child Extensions must use absolute parent paths");
		assert.ok(task.skills.every((path) => path.startsWith("/")), "Child Skills must use absolute parent paths");
		if (runtimePersona.model) assert.equal(task.model, runtimePersona.model);
		const expectedThinking = taskOverrides.thinking ?? runtimePersona.thinking;
		if (expectedThinking) {
			assert.equal(task.thinking, expectedThinking);
			const entries = readFileSync(task.sessionFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
			assert.ok(entries.some((entry) => entry.type === "thinking_level_change" && entry.thinkingLevel === expectedThinking), "The real child did not select the requested thinking level");
		}
		if (extraPackages.length) {
			const commands = JSON.parse(readFileSync(join(taskResult.recordDirectory, "extension-loaded.json"), "utf8"));
			assert.ok(commands.includes("skill:smoke-package-skill"), "Explicit package skill did not load in the real child");
			assert.ok(task.promptTemplates.some((path) => path.endsWith("/prompts/smoke-prompt.md")));
			assert.ok(task.themes.some((path) => path.endsWith("/themes/smoke-theme.json")));
		}
		assert.equal(report.status, "completed");
		assert.equal(report.attemptId, task.currentAttemptId);
		assert.equal(hasAssistantMessage(task.sessionFile), true, `${taskResult.name} produced no assistant event`);
		assert.equal(await herdr.paneExists(task.paneId), false, `${taskResult.name} pane survived tab cleanup`);
	}
	console.log(`PASS ${label}: ${names.length} real child Agent${names.length === 1 ? "" : "s"} completed and cleaned up`);
}

async function runBackgroundCase() {
	delete process.env.PI_HERDR_SUBAGENTS_CHILD;
	writeFileSync(configurationPaths.globalConfig, JSON.stringify({ personas: { reviewer: {
		model: runtimePersona.model,
		thinking: runtimePersona.thinking,
		packages: runtimePersona.packages,
		extensions: runtimePersona.extensions,
		skills: runtimePersona.skills,
	} } }));
	const handlers = new Map();
	const tools = new Map();
	const messages = [];
	const pi = {
		on(name, handler) {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
			return () => {};
		},
		registerTool(tool) { tools.set(tool.name, tool); },
		registerCommand() {},
		events: { emit() {} },
		getCommands() { return []; },
		sendMessage(message, options) { messages.push({ message, options }); },
	};
	registerHerdrSubagents(pi, { herdr, configurationPaths, configurationCwd: root });
	const ctx = {
		cwd: root,
		mode: "rpc",
		isIdle: () => true,
		model: runtimePersona.model ? { provider: runtimePersona.model.split("/", 1)[0], id: runtimePersona.model.slice(runtimePersona.model.indexOf("/") + 1) } : undefined,
		isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "real-background-session" },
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
	let sessionStarted = false;
	try {
		await emit("session_start");
		sessionStarted = true;
		const tool = tools.get("herdr_subagents");
		assert.ok(tool, "The real background smoke did not register herdr_subagents");
		let updates = 0;
		const toolController = new AbortController();
		const response = await tool.execute("real-background-call", {
			background: true,
			label: "real-background",
			concurrency: 1,
			tasks: [{
				name: "hello-background",
				agent: "reviewer",
				prompt: "Do not inspect files. Call subagent_report with status completed, summary 'hello-background completed', and result 'hello'.",
			}],
		}, toolController.signal, () => { updates++; }, ctx);
		assert.equal(response.isError, undefined, response.content?.[0]?.text);
		assert.equal(response.details.status, "running");
		const runId = response.details.runId;
		const recordDirectory = await findRunDirectory(join(root, ".pi", "herdr-subagents", "runs"), runId);
		assert.ok(recordDirectory && existsSync(join(recordDirectory, "run.json")), "durable run record must exist before background acceptance returns");
		const updatesAtDetach = updates;
		toolController.abort(new Error("parent continued"));
		await waitFor(() => messages.length === 1, "automatic delivery for real background run", 120_000);
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(messages.length, 1, "The real background result was delivered more than once");
		assert.equal(updates, updatesAtDetach, "The detached background tool emitted progress after returning");
		assert.match(messages[0].message.content, new RegExp(`Subagent run ${runId} completed`));
		assert.deepEqual(messages[0].options, { triggerTurn: true, deliverAs: "steer" });
		const run = JSON.parse(readFileSync(join(recordDirectory, "run.json"), "utf8"));
		if (run.tabId) tabIds.add(run.tabId);
		const tasks = readdirSync(join(recordDirectory, "tasks")).map((entry) => {
			const task = JSON.parse(readFileSync(join(recordDirectory, "tasks", entry, "task.json"), "utf8"));
			if (task.paneId) paneIds.add(task.paneId);
			assert.deepEqual(task.loadout.selections, {
				packages: runtimePersona.packages,
				extensions: runtimePersona.extensions,
				skills: runtimePersona.skills,
			});
			assert.equal(task.projectTrusted, true);
			assert.equal(task.loadout.projectTrusted, true);
			return { paneId: task.paneId };
		});
		await waitForCleanup({ recordDirectory, tabId: run.tabId, tasks });
		console.log("PASS real-background: durable acceptance detached and delivered one real child result");
	} finally {
		if (sessionStarted) await emit("session_shutdown");
	}
}

try {
	await runCase("real-single", ["hello-single"], 1);
	const packageSource = join(root, "local-package");
	mkdirSync(join(packageSource, "skills", "smoke-package-skill"), { recursive: true });
	mkdirSync(join(packageSource, "prompts"), { recursive: true });
	mkdirSync(join(packageSource, "themes"), { recursive: true });
	writeFileSync(join(packageSource, "package.json"), JSON.stringify({ name: "herdr-smoke-package", version: "1.0.0", pi: { extensions: ["extension.ts"], skills: ["skills"], prompts: ["prompts"], themes: ["themes"] } }));
	writeFileSync(join(packageSource, "skills", "smoke-package-skill", "SKILL.md"), "---\nname: smoke-package-skill\ndescription: A real Herdr package-loading probe\n---\n# Probe\n");
	writeFileSync(join(packageSource, "prompts", "smoke-prompt.md"), "Smoke prompt.");
	writeFileSync(join(packageSource, "themes", "smoke-theme.json"), readFileSync(fileURLToPath(new URL("../../../themes/nightowl.json", import.meta.url)), "utf8"));
	writeFileSync(join(packageSource, "extension.ts"), `import { writeFileSync } from "node:fs";
		import { join } from "node:path";
		export default function (pi) {
			pi.on("session_start", () => writeFileSync(join(process.env.PI_HERDR_SUBAGENTS_TASK_DIR, "extension-loaded.json"), JSON.stringify(pi.getCommands().map((command) => command.name))));
		}`);
	localPackageSource = packageSource;
	await runCase("real-concurrent", ["hello-one", "hello-two"], 2, ["herdr-smoke-package"], {
		...(runtimePersona.model ? { model: runtimePersona.model } : {}),
		thinking: "low",
	});
	await runBackgroundCase();
} catch (error) {
	failed = true;
	const snapshots = [];
	for (const [kind, ids] of [["tab", tabIds], ["pane", paneIds]]) for (const id of ids) {
		const result = spawnSync(process.env.PI_HERDR_SUBAGENTS_HERDR_BINARY?.trim() || "herdr", [kind, "get", id], { encoding: "utf8", timeout: 10_000 });
		snapshots.push({ kind, id, status: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error ? String(result.error) : undefined });
	}
	writeFileSync(join(root, "failure.json"), JSON.stringify({ error: String(error), snapshots }, null, 2));
	console.error(`FAIL real Herdr smoke; preserved diagnostics: ${root}`);
	throw error;
} finally {
	const cleanupErrors = [];
	try { restoreTestFocus(); } catch (error) { cleanupErrors.push(String(error)); }
	for (const tabId of tabIds) await herdr.closeTab(tabId, AbortSignal.timeout(10_000)).catch((error) => {
		if (!/tab[_ -]?not[_ -]?found|unknown tab/i.test(`${error}\n${error.stderr ?? ""}`)) cleanupErrors.push(String(error));
	});
	if (cleanupErrors.length) {
		failed = true;
		writeFileSync(join(root, "teardown-errors.json"), JSON.stringify(cleanupErrors, null, 2));
		console.error(`FAIL smoke teardown; preserved diagnostics: ${root}`);
		process.exitCode = 1;
	}
	if (!failed) rmSync(root, { recursive: true, force: true });
}
