import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import "./runtime.mjs";

const { createAgentSession, createCodemodeExtension, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { default: register } = await import(new URL("../extensions/background-tasks.ts", import.meta.url).href);

async function waitFor(check, label, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await delay(10);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

function makeModelRuntime(directory, providerId, streamSimple) {
	return ModelRuntime.create({
		authPath: join(directory, "auth.json"),
		modelsPath: join(directory, "models.json"),
		refreshOnCreate: false,
	}).then((runtime) => {
		runtime.registerProvider(providerId, {
			name: `Offline ${providerId} fixture`,
			baseUrl: "http://127.0.0.1:1",
			api: providerId,
			apiKey: "fixture-not-a-secret",
			models: [{
				id: "deterministic",
				name: "Offline fixture",
				reasoning: false,
				input: ["text"],
				contextWindow: 128000,
				maxTokens: 4096,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			}],
			streamSimple,
		});
		return runtime;
	});
}

function makeMessage(model, stopReason, content) {
	return {
		role: "assistant",
		api: model.api,
		provider: model.provider,
		model: model.id,
		timestamp: Date.now(),
		content,
		stopReason,
		usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	};
}

test("real Pi auto-backgrounds a long foreground bash command with same PID and lossless output", { timeout: 25000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-promote-auto-"));
	const release = join(directory, "release");
	const requests = [], bashResults = [], errors = [];
	let session;
	try {
		const modelRuntime = await makeModelRuntime(directory, "bg-promote-auto", (model, context) => {
			requests.push(JSON.stringify(context.messages));
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = requests.length === 1
					? makeMessage(model, "toolUse", [{
						type: "toolCall",
						id: "fg-1",
						name: "bash",
						arguments: {
							command: `printf 'BEFORE_PID=%s\\n' "$$"; printf '%s' "$$" > pid.txt; while [ ! -f release ]; do sleep 0.02; done; printf 'AFTER_PID=%s\\n' "$$"; exit 7`,
							description: "Long foreground build",
						},
					}])
					: makeMessage(model, "stop", [{ type: "text", text: `REPLY_${requests.length}` }]);
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [(pi) => register(pi, { autoBackgroundMs: 250 })],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-promote-auto", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		assert.deepEqual(created.extensionsResult.errors, []);
		session.extensionRunner.onError((error) => errors.push(error));
		session.subscribe((event) => {
			if (event.type === "tool_execution_end" && event.toolName === "bash") bashResults.push(event.result);
		});
		await session.bindExtensions({ mode: "tui" });

		await session.prompt("Run a long foreground command.");
		assert.equal(bashResults.length, 1);
		const promoted = bashResults[0];
		assert.equal(promoted.structuredContent.backgrounded_reason, "auto_timeout");
		const task = promoted.structuredContent.task;
		assert.equal(task.status, "running");
		assert.match(promoted.content[0].text, /Moved to background/);
		assert.match(promoted.content[0].text, /BEFORE_PID=/);
		assert.ok(!promoted.content[0].text.includes(task.log_path), "promotion text must not expose log_path before completion");
		assert.equal(requests.length, 2);
		assert.equal(session.isIdle, true);

		await waitFor(() => existsSync(join(directory, "pid.txt")), "pid file");
		const originalPid = Number(readFileSync(join(directory, "pid.txt"), "utf8").trim());
		process.kill(originalPid, 0); // Process must still be alive after promotion!

		writeFileSync(release, "go");
		await waitFor(() => requests.length === 3 && session.isIdle, "completion wake after promotion");

		const log = readFileSync(task.log_path, "utf8");
		assert.equal(log, `BEFORE_PID=${originalPid}\nAFTER_PID=${originalPid}\n`, "same PID and zero dropped/duplicated bytes across promotion");
		assert.match(requests[2], /\[Background task finished\]/);
		assert.match(requests[2], /exit 7/);
		await delay(200);
		assert.equal(requests.length, 3, "exactly one completion wake");
		assert.deepEqual(errors, []);
	} finally {
		if (session) {
			await session.abort();
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

test("real Pi Alt+G shortcut promotes foreground bash with explicit timeout without killing process", { timeout: 25000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-promote-manual-"));
	const release = join(directory, "release");
	const requests = [], bashResults = [], errors = [];
	let session;
	try {
		const modelRuntime = await makeModelRuntime(directory, "bg-promote-manual", (model, context) => {
			requests.push(JSON.stringify(context.messages));
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = requests.length === 1
					? makeMessage(model, "toolUse", [{
						type: "toolCall",
						id: "fg-manual",
						name: "bash",
						arguments: {
							command: `printf 'MANUAL_START=%s\\n' "$$"; printf '%s' "$$" > pid.txt; while [ ! -f release ]; do sleep 0.02; done; printf 'MANUAL_END=%s\\n' "$$"`,
							timeout: 1,
							description: "Manual background test",
						},
					}])
					: makeMessage(model, "stop", [{ type: "text", text: `REPLY_${requests.length}` }]);
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [register],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-promote-manual", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		assert.deepEqual(created.extensionsResult.errors, []);
		session.extensionRunner.onError((error) => errors.push(error));
		session.subscribe((event) => {
			if (event.type === "tool_execution_end" && event.toolName === "bash") bashResults.push(event.result);
		});
		await session.bindExtensions({ mode: "tui" });
		const shortcuts = session.extensionRunner.getShortcuts({});
		assert.equal(session.extensionRunner.getShortcutDiagnostics().length, 0, "alt+g and alt+j must have zero shortcut conflicts");
		const altG = shortcuts.get("alt+g");
		assert.ok(altG, "alt+g shortcut must be registered");

		const prompting = session.prompt("Run a command and move it to background with Alt+G.");
		await waitFor(() => existsSync(join(directory, "pid.txt")), "pid file");
		const originalPid = Number(readFileSync(join(directory, "pid.txt"), "utf8").trim());
		await altG.handler();
		await prompting;

		assert.equal(bashResults.length, 1);
		assert.equal(bashResults[0].structuredContent.backgrounded_reason, "manual");
		const task = bashResults[0].structuredContent.task;
		// Wait past the original 1-second foreground timeout to prove it was disarmed on promotion.
		await delay(1200);
		process.kill(originalPid, 0);
		writeFileSync(release, "go");
		await waitFor(() => requests.length === 3 && session.isIdle, "completion wake after Alt+G");

		const log = readFileSync(task.log_path, "utf8");
		assert.equal(log, `MANUAL_START=${originalPid}\nMANUAL_END=${originalPid}\n`);
		assert.match(requests[2], /\[Background task finished\]/);
		assert.deepEqual(errors, []);
	} finally {
		if (session) {
			await session.abort();
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

test("real Pi steering message promotes foreground bash so user steer reaches the next request immediately", { timeout: 25000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-promote-steer-"));
	const release = join(directory, "release");
	const requests = [], bashResults = [], errors = [];
	let session;
	try {
		const modelRuntime = await makeModelRuntime(directory, "bg-promote-steer", (model, context) => {
			requests.push(JSON.stringify(context.messages));
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = requests.length === 1
					? makeMessage(model, "toolUse", [{
						type: "toolCall",
						id: "fg-steer",
						name: "bash",
						arguments: {
							command: `printf 'STEER_BEFORE\\n'; printf '%s' "$$" > pid.txt; while [ ! -f release ]; do sleep 0.02; done; printf 'STEER_AFTER\\n'`,
						},
					}])
					: makeMessage(model, "stop", [{ type: "text", text: `REPLY_${requests.length}` }]);
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [(pi) => register(pi, { autoBackgroundMs: 60_000, steerBackgroundMs: 200 })],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-promote-steer", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		assert.deepEqual(created.extensionsResult.errors, []);
		session.extensionRunner.onError((error) => errors.push(error));
		session.subscribe((event) => {
			if (event.type === "tool_execution_end" && event.toolName === "bash") bashResults.push(event.result);
		});
		await session.bindExtensions({ mode: "tui" });

		const prompting = session.prompt("Run a command while user steers.");
		await waitFor(() => existsSync(join(directory, "pid.txt")), "pid file");
		// Send steer early (before 200ms threshold) to verify delayed re-check works end-to-end.
		await session.prompt("USER_STEER_MESSAGE", { streamingBehavior: "steer" });
		await prompting;

		assert.equal(bashResults.length, 1);
		assert.equal(bashResults[0].structuredContent.backgrounded_reason, "user_steer");
		assert.equal(requests.length, 2);
		assert.match(requests[1], /USER_STEER_MESSAGE/, "steer message reaches the very next model request");
		assert.equal(session.isIdle, true);

		const task = bashResults[0].structuredContent.task;
		writeFileSync(release, "go");
		await waitFor(() => requests.length === 3 && session.isIdle, "completion wake after steer promotion");
		assert.equal(readFileSync(task.log_path, "utf8"), "STEER_BEFORE\nSTEER_AFTER\n");
		assert.match(requests[2], /\[Background task finished\]/);
		assert.deepEqual(errors, []);
	} finally {
		if (session) {
			await session.abort();
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

test("real Pi print mode never auto-backgrounds foreground bash", { timeout: 20000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-print-guard-"));
	const bashResults = [], errors = [];
	let session;
	try {
		let turn = 0;
		const modelRuntime = await makeModelRuntime(directory, "bg-print-guard", (model) => {
			turn++;
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = turn === 1
					? makeMessage(model, "toolUse", [{
						type: "toolCall",
						id: "fg-print",
						name: "bash",
						arguments: { command: "sleep 0.35; printf 'SYNC_DONE\\n'" },
					}])
					: makeMessage(model, "stop", [{ type: "text", text: "PRINT_OK" }]);
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [(pi) => register(pi, { autoBackgroundMs: 100 })],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-print-guard", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		session.extensionRunner.onError((error) => errors.push(error));
		session.subscribe((event) => {
			if (event.type === "tool_execution_end" && event.toolName === "bash") bashResults.push(event.result);
		});
		await session.bindExtensions({ mode: "print" });

		await session.prompt("Run a 350ms command in print mode.");
		assert.equal(bashResults.length, 1);
		assert.equal(bashResults[0].structuredContent.exit_code, 0);
		assert.equal(bashResults[0].structuredContent.output, "SYNC_DONE\n");
		assert.equal(bashResults[0].structuredContent.background_task_id, undefined);
		assert.deepEqual(errors, []);
	} finally {
		if (session) {
			await session.abort();
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

test("real Pi Codemode keeps native bash structuredContent, rejects run_in_background, and never auto-backgrounds", { timeout: 25000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-codemode-bash-"));
	const codemodeResults = [], errors = [];
	let session;
	try {
		let turn = 0;
		const modelRuntime = await makeModelRuntime(directory, "bg-codemode-bash", (model) => {
			turn++;
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = turn === 1
					? makeMessage(model, "toolUse", [{
						type: "toolCall",
						id: "cm-1",
						name: "codemode",
						arguments: {
							code: `
const syncRes = await tools.bash({ command: "sleep 0.3; printf 'CODEMODE_SYNC\\n'" });
let bgRejected = false;
try { await tools.bash({ command: "printf nope", run_in_background: true }); }
catch { bgRejected = true; }
text(JSON.stringify({ exit_code: syncRes.exit_code, output: syncRes.output, hasWallTime: typeof syncRes.wall_time_seconds === "number", bgRejected }));
`,
						},
					}])
					: makeMessage(model, "stop", [{ type: "text", text: "CODEMODE_OK" }]);
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off", defaultTools: ["+codemode"] });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [createCodemodeExtension(), (pi) => register(pi, { autoBackgroundMs: 100 })],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-codemode-bash", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		assert.deepEqual(created.extensionsResult.errors, []);
		session.extensionRunner.onError((error) => errors.push(error));
		session.subscribe((event) => {
			if (event.type === "tool_execution_end" && event.toolName === "codemode") codemodeResults.push(event.result);
		});
		await session.bindExtensions({ mode: "tui" });

		await session.prompt("Test codemode bash parity.");
		assert.equal(codemodeResults.length, 1);
		const text = codemodeResults[0].content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
		assert.match(text, /"exit_code":0/);
		assert.match(text, /"output":"CODEMODE_SYNC\\n"/);
		assert.match(text, /"hasWallTime":true/);
		assert.match(text, /"bgRejected":true/);
		assert.deepEqual(errors, []);
	} finally {
		if (session) {
			await session.abort();
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

test("real Pi runs same-turn write + bash strictly in order without racing", { timeout: 20000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-sequential-"));
	const order = [], bashResults = [], errors = [];
	let session;
	try {
		let turn = 0;
		const modelRuntime = await makeModelRuntime(directory, "bg-sequential", (model) => {
			turn++;
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = turn === 1
					? makeMessage(model, "toolUse", [
						{ type: "toolCall", id: "write-script", name: "write", arguments: { path: "td.sh", content: "#!/bin/sh\necho WRITTEN_OK\n" } },
						{ type: "toolCall", id: "run-script", name: "bash", arguments: { command: "sh td.sh" } },
					])
					: makeMessage(model, "stop", [{ type: "text", text: "SEQUENTIAL_OK" }]);
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [register],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-sequential", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		assert.deepEqual(created.extensionsResult.errors, []);
		session.extensionRunner.onError((error) => errors.push(error));
		session.subscribe((event) => {
			if (event.type === "tool_execution_start" || event.type === "tool_execution_end") {
				order.push(`${event.type}:${event.toolName}`);
			}
			if (event.type === "tool_execution_end" && event.toolName === "bash") bashResults.push(event.result);
		});
		await session.bindExtensions({ mode: "tui" });

		await session.prompt("Write td.sh and run it in the same turn.");
		assert.deepEqual(order, [
			"tool_execution_start:write",
			"tool_execution_end:write",
			"tool_execution_start:bash",
			"tool_execution_end:bash",
		], "bash must wait for write to finish before starting");
		assert.equal(bashResults.length, 1);
		assert.equal(bashResults[0].structuredContent.exit_code, 0);
		assert.equal(bashResults[0].structuredContent.output, "WRITTEN_OK\n");
		assert.deepEqual(errors, []);
	} finally {
		if (session) {
			await session.abort();
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
		}
		rmSync(directory, { recursive: true, force: true });
	}
});

test("overriding bash with defaultActive: false does not re-enable bash in read-only sessions", { timeout: 20000 }, async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-readonly-"));
	let session;
	try {
		const modelRuntime = await makeModelRuntime(directory, "bg-readonly", () => {
			throw new Error("No model request expected");
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [register],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel("bg-readonly", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
			tools: ["read", "grep"],
		});
		session = created.session;
		assert.equal(session.getActiveToolNames().includes("bash"), false, "read-only sessions must not have bash re-activated");
	} finally {
		session?.dispose();
		rmSync(directory, { recursive: true, force: true });
	}
});
