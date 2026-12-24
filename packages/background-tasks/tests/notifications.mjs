import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { piBinary } from "./runtime.mjs";

const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { default: registerBackgroundTasks } = await import(process.env.BG_TEST_EXTENSION
	? pathToFileURL(process.env.BG_TEST_EXTENSION).href : new URL("../extensions/background-tasks.ts", import.meta.url).href);

async function waitFor(check, label) {
	for (let i = 0; i < 1000; i++) {
		if (check()) return;
		await delay(10);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

test("native model receives persistent wait guidance and a concise start reminder", () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-guidance-"));
	try {
		const events = join(directory, "events.jsonl");
		const output = execFileSync(piBinary, [
			"--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-session", "--offline",
			"-e", "builtin:codemode", "-e", fileURLToPath(new URL("../extensions/background-tasks.ts", import.meta.url)),
			"-e", fileURLToPath(new URL("fixtures/provider.ts", import.meta.url)),
			"--tools", "bash,codemode,background_task", "--model", "bg-fixture/deterministic", "-p", "SMOKE_GUIDANCE",
		], { cwd: directory, encoding: "utf8", timeout: 30000,
			env: { ...process.env, PI_CODING_AGENT_DIR: directory, PI_OFFLINE: "1", BG_SMOKE_EVENTS: events }, stdio: ["ignore", "pipe", "pipe"] });
		assert.match(output, /Main agent is ready/);
		const records = readFileSync(events, "utf8").trim().split("\n").map((line) => JSON.parse(line));
		const started = records.find((entry) => entry.event === "tool_end" && entry.name === "bash");
		assert.equal(started.isError, false);
		const notice = "Completion will resume you automatically — do not poll its output or sleep while waiting. Continue independent work if any remains; otherwise end the turn now.";
		assert.equal(started.result.structuredContent.guidance, undefined);
		assert.equal(records.some((entry) => entry.event === "tool_end" && entry.name === "codemode"), false);
		const requests = records.filter((entry) => entry.event === "request");
		assert.deepEqual(requests[0].tools, ["bash", "codemode", "background_task"]);
		assert.match(requests[0].bashRunInBackgroundDescription, /Stdout\/stderr are saved to a unique per-task log; its path is reported on completion\./);
		assert.match(requests[0].bashDescription, /over 2 minutes/);
		assert.match(requests[0].bashDescription, /one-shot condition waits/);
		assert.match(requests[0].bashDescription, /session-scoped and do not survive reload or exit/);
		assert.match(requests[0].backgroundDescription, /completion notifies you automatically/);
		assert.match(requests[0].backgroundDescription, /session-scoped/);
		assert.ok(!requests[0].backgroundDescription.includes(notice));
		assert.ok(!requests[0].backgroundDescription.includes("Codemode:"));
		assert.ok(requests[1].text.includes(notice), "the next model request sees the task-specific reminder");
		assert.ok(!started.result.content[0].text.includes(started.result.structuredContent.task.log_path));
	} finally { rmSync(directory, { recursive: true, force: true }); }
});

test("default system prompt lists background_task and adds its tool-scoped wait rule", async () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-system-prompt-"));
	let session;
	try {
		const modelRuntime = await ModelRuntime.create({ authPath: join(directory, "auth.json"), modelsPath: join(directory, "models.json"), refreshOnCreate: false });
		modelRuntime.registerProvider("bg-system-prompt", {
			name: "Offline system-prompt fixture", baseUrl: "http://127.0.0.1:1", api: "bg-system-prompt", apiKey: "fixture-not-a-secret",
			models: [{ id: "deterministic", name: "Offline fixture", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
			streamSimple() { throw new Error("No model request expected"); },
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [registerBackgroundTasks],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime, model: modelRuntime.getModel("bg-system-prompt", "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(directory),
		});
		session = created.session;
		assert.deepEqual(created.extensionsResult.errors, []);
		assert.match(session.systemPrompt, /<tools>[\s\S]*- bash: Execute bash commands \(foreground or background\)[\s\S]*- background_task: Inspect or cancel background shell tasks \(list, output, cancel\)[\s\S]*<\/tools>/);
		const rules = session.systemPrompt.match(/<rules>([\s\S]*?)<\/rules>/);
		assert.ok(rules, "default system prompt should contain a rules section");
		assert.match(rules[1], /After starting or backgrounding a command, continue only work independent of its result/);
		assert.match(rules[1], /Use background_task list or output only when the user asks or a current decision genuinely requires inspecting status or output/);
	} finally {
		session?.dispose();
		rmSync(directory, { recursive: true, force: true });
	}
});

test("native Codemode cannot discover or call the model-only background tool", () => {
	const directory = mkdtempSync(join(tmpdir(), "pi-bg-exposure-"));
	try {
		const events = join(directory, "events.jsonl");
		const output = execFileSync(piBinary, [
			"--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-session", "--offline",
			"-e", "builtin:codemode", "-e", fileURLToPath(new URL("../extensions/background-tasks.ts", import.meta.url)),
			"-e", fileURLToPath(new URL("fixtures/provider.ts", import.meta.url)),
			"--tools", "bash,codemode,background_task", "--model", "bg-fixture/deterministic", "-p", "SMOKE_EXPOSURE",
		], { cwd: directory, encoding: "utf8", timeout: 30000,
			env: { ...process.env, PI_CODING_AGENT_DIR: directory, PI_OFFLINE: "1", BG_SMOKE_EVENTS: events }, stdio: ["ignore", "pipe", "pipe"] });
		assert.match(output, /Main agent is ready/);
		const records = readFileSync(events, "utf8").trim().split("\n").map((line) => JSON.parse(line));
		const codemode = records.find((entry) => entry.event === "tool_end" && entry.name === "codemode");
		assert.equal(codemode.isError, false);
		const text = codemode.result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
		assert.match(text, /"discovered":false/);
		assert.match(text, /"available":false/);
		assert.match(text, /BACKGROUND_CALL_BLOCKED/);
		assert.match(text, /BASH_BG_BLOCKED/);
		assert.doesNotMatch(text, /UNEXPECTED_SUCCESS|UNEXPECTED_BASH_BG/);
		assert.equal(records.some((entry) => entry.event === "tool_end" && entry.name === "background_task"), false);
		assert.equal(existsSync(join(directory, "should-not-exist")), false);
		assert.ok(records.find((entry) => entry.event === "request").tools.includes("background_task"));
	} finally { rmSync(directory, { recursive: true, force: true }); }
});

for (const mode of ["codemode", "direct"]) {
	for (const reads of [0, 1, 2]) {
		test(`real Pi ${mode} blocker merges four completions, excluding ${reads} model-read results`, () => {
			const directory = mkdtempSync(join(tmpdir(), "pi-bg-notifications-"));
			try {
				const events = join(directory, "events.jsonl");
				writeFileSync(join(directory, "settings.json"), JSON.stringify({ quietStartup: true, followUpMode: "one-at-a-time", steeringMode: "one-at-a-time" }));
				const output = execFileSync(piBinary, [
					"--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-session", "--offline",
					"-e", "builtin:codemode", "-e", process.env.BG_TEST_EXTENSION ?? fileURLToPath(new URL("../extensions/background-tasks.ts", import.meta.url)),
					"-e", fileURLToPath(new URL("fixtures/notifications.ts", import.meta.url)),
					"--tools", "bash,codemode,background_task,synchronous_subagent_fixture", "--model", "bg-notifications/deterministic", "--mode", "json", "-p", "Run the synchronous subagent scenario",
				], { cwd: directory, encoding: "utf8", timeout: 30000, env: { ...process.env, PI_CODING_AGENT_DIR: directory, PI_OFFLINE: "1", BG_NOTIFICATION_EVENTS: events, BG_NOTIFICATION_READS: String(reads), BG_NOTIFICATION_MODE: mode }, stdio: ["ignore", "pipe", "pipe"] });
				assert.doesNotMatch(output, /Failed to load|Error loading|Fixture shell jobs did not finish/);
				const records = readFileSync(events, "utf8").trim().split("\n").map((line) => JSON.parse(line));
				const returned = records.find((entry) => entry.event === "returned");
				assert.ok(returned, `the blocking tool finished all real shell jobs\n${output}`);
				assert.equal(returned.tasks.length, 4);
				assert.equal(returned.consumed.length, reads);
				assert.ok(returned.tasks.filter((task) => returned.consumed.includes(task.id)).every((task) => task.status === "failed" && task.exit_code === 7));
				const transcript = output.trim().split("\n").map((line) => JSON.parse(line));
				const notifications = transcript.filter((entry) =>
					(entry.type === "entry_appended" && entry.entry.customType === "background-task-finished") ||
					(entry.type === "message_start" && entry.message.customType === "background-task-finished")
				);
				assert.equal(notifications.length, 1);
				const message = notifications[0].entry ?? notifications[0].message;
				const tasks = message.details.tasks;
				assert.equal(tasks.length, 4 - reads);
				assert.ok(tasks.every((task) => task.status === "failed" && task.exit_code === 7));
				assert.ok(tasks.every((task) => !returned.consumed.includes(task.id)));
				for (const task of tasks) assert.ok(message.content.includes(task.log_path), "completion provides the captured output location");
				assert.doesNotMatch(message.content, /RESULT wave/, "command output is not injected automatically");
				assert.match(message.content, /Inspect logs progressively as needed/);
				for (const task of returned.tasks.filter((task) => returned.consumed.includes(task.id))) assert.ok(!message.content.includes(`RESULT ${task.description}`), "consumed output is not delivered twice");
				assert.ok(Buffer.byteLength(message.content) <= 16384);
				assert.deepEqual([...returned.consumed, ...tasks.map((task) => task.id)].sort(), returned.tasks.map((task) => task.id).sort());
				const toolEnd = transcript.findLastIndex((entry) => entry.type === "tool_execution_end" && ["synchronous_subagent_fixture", "codemode"].includes(entry.toolName));
				assert.ok(toolEnd >= 0 && transcript.indexOf(notifications[0]) > toolEnd, "the notification cannot interrupt the synchronous tool");
				assert.match(message.content, /Ended at: \d{4}-/);
				const requests = records.filter((entry) => entry.event === "request");
				assert.equal(requests.length, 3, "no extra model turns after the final report");
				const nextContext = JSON.stringify(requests.at(-1).messages);
				assert.equal((nextContext.match(/\[Background task finished\]/g) ?? []).length, 1);
				assert.doesNotMatch(nextContext, /FINAL_REPORT/, "completion is delivered before, not after, the final report");
				const contextText = requests.at(-1).messages.flatMap((message) => typeof message.content === "string" ? [message.content] : (message.content ?? []).filter((block) => block.type === "text").map((block) => block.text)).join("\n");
				for (const task of returned.tasks.filter((task) => !returned.consumed.includes(task.id))) {
					assert.ok(contextText.includes(task.id));
					assert.ok(contextText.includes(task.log_path), "the next model request can locate output for on-demand inspection");
				}
			} finally { rmSync(directory, { recursive: true, force: true }); }
		});
	}
}
