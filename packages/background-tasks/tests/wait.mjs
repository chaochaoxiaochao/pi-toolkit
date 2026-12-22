import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import "./runtime.mjs";

const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { default: register } = await import(process.env.BG_TEST_EXTENSION
	? pathToFileURL(process.env.BG_TEST_EXTENSION).href : new URL("../extensions/background-tasks.ts", import.meta.url).href);

for (const ending of ["completion", "user message"]) {
	test(`real Pi wait ends on ${ending} within the same run`, { timeout: 20000 }, async (t) => {
		const directory = mkdtempSync(join(tmpdir(), "pi-bg-wait-"));
		const release = join(directory, "release");
		const requests = [], waits = [], errors = [];
		let session, task, waitStarted = 0, waitEnded = 0;
		const waitFor = async (check, label) => {
			for (let i = 0; i < 1000; i++) {
				if (check()) return;
				await delay(10);
			}
			throw new Error(`Timed out waiting for ${label}`);
		};
		try {
			const modelRuntime = await ModelRuntime.create({ authPath: join(directory, "auth.json"), modelsPath: join(directory, "models.json"), refreshOnCreate: false });
			modelRuntime.registerProvider("bg-wait", {
				name: "Offline wait fixture", baseUrl: "http://127.0.0.1:1", api: "bg-wait", apiKey: "fixture-not-a-secret",
				models: [{ id: "deterministic", name: "Offline fixture", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
				streamSimple(model, context) {
					requests.push(JSON.stringify(context.messages));
					const stream = createAssistantMessageEventStream();
					queueMicrotask(() => {
						const message = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content: [], stopReason: "toolUse",
							usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
						if (requests.length === 1) message.content.push({ type: "toolCall", id: "start", name: "background_task", arguments: {
							action: "start", command: "while [ ! -f release ]; do sleep 0.01; done; printf 'shell result\\n'; exit 7", timeout: 15,
						} });
						else if (requests.length === 2) message.content.push({ type: "toolCall", id: "wait", name: "background_task", arguments: { action: "wait", id: task.id, timeout: 1500 } });
						else {
							message.stopReason = "stop";
							message.content.push({ type: "text", text: `REPLY_${requests.length}` });
						}
						stream.push({ type: "start", partial: message });
						stream.push({ type: "done", reason: message.stopReason, message });
					});
					return stream;
				},
			});
			const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
			const resourceLoader = new DefaultResourceLoader({
				cwd: directory, agentDir: directory, settingsManager,
				noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
				extensionFactories: [register],
			});
			await resourceLoader.reload();
			const created = await createAgentSession({ cwd: directory, agentDir: directory, modelRuntime, model: modelRuntime.getModel("bg-wait", "deterministic"), thinkingLevel: "off", resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(directory), tools: ["background_task"] });
			session = created.session;
			assert.deepEqual(created.extensionsResult.errors, []);
			session.extensionRunner.onError((error) => errors.push(error));
			session.subscribe((event) => {
				if (event.toolName !== "background_task") return;
				if (event.type === "tool_execution_start" && event.args.action === "wait") waitStarted = Date.now();
				if (event.type !== "tool_execution_end") return;
				if (event.result.structuredContent.action === "start") task = event.result.structuredContent.task;
				else { waitEnded = Date.now(); waits.push(event.result); }
			});
			await session.bindExtensions({});
			const prompting = session.prompt("Start a job and wait for it.");
			await waitFor(() => waitStarted, "the wait call");
			await delay(300);
			assert.equal(waits.length, 0, "wait blocks while the task runs");
			assert.equal(session.isIdle, false);
			assert.equal(requests.length, 2, "waiting makes no model request");
			const signalled = Date.now();
			if (ending === "completion") writeFileSync(release, "go");
			else await session.prompt("USER_STEER", { streamingBehavior: "steer" });
			await prompting;
			assert.ok(waitEnded - signalled < 1000, `wait ended ${waitEnded - signalled}ms after the ${ending}`);
			assert.equal(requests.length, 3);
			if (ending === "completion") {
				assert.equal(waits[0].structuredContent.task.exit_code, 7);
				assert.match(requests[2], /shell result/);
				await delay(200);
				assert.equal(requests.length, 3, "the consumed completion starts no extra turn");
				assert.doesNotMatch(requests[2], /\[Background task finished\]/);
			} else {
				assert.equal(waits[0].structuredContent.task.status, "running");
				assert.match(requests[2], /USER_STEER/, "the message reaches the very next model request");
				assert.equal(session.isIdle, true);
				writeFileSync(release, "go");
				await waitFor(() => requests.length === 4 && session.isIdle, "the completion wake");
				assert.match(requests[3], /\[Background task finished\]/);
			}
			assert.deepEqual(errors, []);
			t.diagnostic(JSON.stringify({ ending, endedAfterMs: waitEnded - signalled, requests: requests.length }));
		} finally {
			if (session) {
				await session.abort();
				await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
				session.dispose();
			}
			rmSync(directory, { recursive: true, force: true });
		}
	});
}
