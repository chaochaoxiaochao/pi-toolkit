// Verify model-family classification, per-request prompt injection, model switching,
// override/fallback resolution, /btw shared prefix, and postinstall syncing.
import "../../../packages/background-tasks/tests/runtime.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { default: providerInstructions, providerFamily } = await import("../index.ts");
const { default: btw } = await import("../../btw/index.ts");

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const extensionFile = fileURLToPath(new URL("../index.ts", import.meta.url));
const bundled = (family) => readFileSync(join(repoRoot, "global", "providers", `${family}.md`), "utf8").trim();

// 1. Model-family classification
for (const [model, expected] of [
	[{ provider: "openai", api: "openai-responses", id: "gpt-5.4" }, "openai"],
	[{ provider: "openai-codex", api: "openai-codex-responses", id: "gpt-5.6-codex" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "chat-latest" }, "openai"],
	[{ provider: "azure-openai-responses", api: "azure-openai-responses", id: "chat-latest" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "chatgpt-4o-latest" }, "openai"],
	[{ provider: "amazon-bedrock", api: "bedrock-converse-stream", id: "openai.gpt-5.4" }, "openai"],
	[{ provider: "amazon-bedrock", api: "bedrock-converse-stream", id: "us.openai.gpt-5.4" }, "openai"],
	[{ provider: "amazon-bedrock", api: "bedrock-converse-stream", id: "global.openai.gpt-5.6-luna" }, "openai"],
	[{ provider: "amazon-bedrock", api: "bedrock-converse-stream", id: "openai.gpt-oss-120b-1:0" }, "openai"],
	[{ provider: "openrouter", api: "openai-completions", id: "openai/GPT-4o" }, "openai"],
	[{ provider: "openrouter", api: "openai-completions", id: "openai/o3:free" }, "openai"],
	[{ provider: "openrouter", api: "openai-completions", id: "openai/o1:beta" }, "openai"],
	[{ provider: "openrouter", api: "openai-completions", id: "openai/codex:free" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "o1" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "o1-mini" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "o3-pro" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "o4-mini" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "codex" }, "openai"],
	[{ provider: "openai", api: "openai-responses", id: "openai/codex-mini-latest" }, "openai"],
	[{ provider: "anthropic", api: "anthropic-messages", id: "claude-opus-4-6" }, "anthropic"],
	[{ provider: "openrouter", api: "openai-completions", id: "anthropic/claude-sonnet-4" }, "anthropic"],
	[{ provider: "bedrock", api: "bedrock-converse-stream", id: "us.anthropic.claude-sonnet-4-20250514-v1:0" }, "anthropic"],
	[{ provider: "bedrock", api: "bedrock-converse-stream", id: "anthropic.claude-3-7-sonnet-20250219-v1:0" }, "anthropic"],
	[{ provider: "bedrock", api: "bedrock-converse-stream", id: "global.anthropic.claude-opus-4-6-v1" }, "anthropic"],
	[{ provider: "claude-cage", api: "claude-cage", id: "default" }, "anthropic"],
	[{ provider: "claude-cage", api: "claude-cage", id: "sonnet" }, "anthropic"],
	[{ provider: "claude-cage", api: "claude-cage", id: "opus[1m]" }, "anthropic"],
	[{ provider: "claude-cage", api: "claude-cage", id: "claude-opus-4-6" }, "anthropic"],
	[{ provider: "google", api: "google-generative-ai", id: "gemini-2.5-pro" }, "google"],
	[{ provider: "google-vertex", api: "google-vertex", id: "publishers/google/models/gemini-2.5-flash" }, "google"],
	[{ provider: "openrouter", api: "openai-completions", id: "google/gemini-3-pro-preview" }, "google"],
	[undefined, undefined],
	[{ provider: "agy", api: "pi-acp", id: "gemini-3-pro" }, undefined],
	[{ provider: "agy", api: "antigravity-acp", id: "claude-opus-4-6" }, undefined],
	[{ provider: "deepseek", api: "openai-completions", id: "deepseek-r1" }, undefined],
	[{ provider: "openai", api: "openai-responses", id: "o2-preview" }, undefined],
	[{ provider: "custom", api: "custom", id: "chat-latest" }, undefined],
	[{ provider: "custom", api: "custom", id: "default" }, undefined],
]) {
	assert.equal(providerFamily(model), expected, `providerFamily(${JSON.stringify(model)})`);
}

// 2. Extension discovery event and cloned context_with_system return contract
{
	const listeners = new Map();
	const hooks = new Map();
	providerInstructions({
		events: { on(name, fn) { listeners.set(name, fn); } },
		on(name, fn) { hooks.set(name, fn); },
	});
	const announced = [];
	listeners.get("provider-instructions:extension-request")({ add: (path) => announced.push(path) });
	assert.deepEqual(announced, [extensionFile]);

	const bareHead = { role: "system" };
	const result = hooks.get("context_with_system")(
		{ messages: [bareHead, { role: "user", content: "hi" }] },
		{ model: { provider: "openai", api: "openai-responses", id: "gpt-5.4" } },
	);
	assert.equal(bareHead.sections, undefined, "handler must not mutate the input system message in place");
	assert.equal(result.messages.length, 2);
	assert.equal(result.messages[0].sections.provider_instructions, bundled("openai"));
}

// 3. Real Pi session: per-request injection, model switching, overrides, non-persistence, and /btw prefix sharing
const root = mkdtempSync(join(tmpdir(), "provider-instructions-"));
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalCwd = process.cwd();
const sessions = new Set();

async function dispose(session) {
	await session.abort();
	await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
	session.dispose();
	sessions.delete(session);
}

try {
	process.chdir(root);
	process.env.PI_CODING_AGENT_DIR = root;
	const settings = { retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off" };
	writeFileSync(join(root, "settings.json"), JSON.stringify(settings));

	const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: join(root, "models.json"), refreshOnCreate: false });
	const requests = [];
	const modelSpec = (id) => ({
		id, name: id, reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	});
	runtime.registerProvider("fixture", {
		name: "Offline fixture", api: "fixture-api", apiKey: "not-secret", baseUrl: "http://127.0.0.1:1",
		models: [modelSpec("gpt-5.4"), modelSpec("claude-opus-4-6"), modelSpec("gemini-2.5-pro"), modelSpec("other-model")],
		streamSimple(model, context) {
			requests.push({ model: model.id, context: structuredClone(context) });
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = {
					role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
					content: [{ type: "text", text: `REPLY_${requests.length}` }], stopReason: "stop",
					usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				};
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: "stop", message });
			});
			return stream;
		},
	});

	const settingsManager = SettingsManager.inMemory(settings);
	const loader = new DefaultResourceLoader({
		cwd: root, agentDir: root, settingsManager,
		noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
		extensionFactories: [providerInstructions, btw],
	});
	await loader.reload();
	const manager = SessionManager.inMemory(root);
	const { session, extensionsResult } = await createAgentSession({
		cwd: root, agentDir: root, modelRuntime: runtime,
		model: runtime.getModel("fixture", "gpt-5.4"), thinkingLevel: "off",
		resourceLoader: loader, sessionManager: manager, settingsManager,
		tools: ["read", "bash", "edit", "write", "grep", "find", "ls"],
	});
	assert.deepEqual(extensionsResult.errors, []);
	sessions.add(session);
	await session.bindExtensions({});

	const systems = (req) => req.context.messages.filter((message) => message.role === "system");

	// OpenAI request uses bundled fallback when ~/.pi/agent/providers/openai.md is absent
	await session.prompt("FIRST_OPENAI");
	assert.equal(requests.length, 1);
	assert.equal(systems(requests[0])[0].sections.provider_instructions, bundled("openai"));
	assert.equal(
		session.messages.some((message) => message.role === "system" && message.sections?.provider_instructions),
		false,
		"provider_instructions must not be persisted into session history",
	);

	// /btw shares the exact leading system message (including provider_instructions) and does not duplicate it in the delta patch
	await session.prompt("/btw SIDE_QUESTION");
	assert.equal(requests.length, 2);
	assert.equal(systems(requests[1]).length, 2, "/btw must send leading parent system message plus delta system patch");
	assert.deepEqual(systems(requests[1])[0], systems(requests[0])[0], "/btw must share the parent's leading system message including provider_instructions");
	assert.equal(systems(requests[1]).at(-1).sections.provider_instructions, undefined, "/btw delta patch must not resend provider_instructions");

	// Switching models swaps provider_instructions per request without leaking previous model guidance
	await session.setModel(runtime.getModel("fixture", "claude-opus-4-6"));
	await session.prompt("SECOND_ANTHROPIC");
	assert.equal(systems(requests[2])[0].sections.provider_instructions, bundled("anthropic"));

	// /btw after a model switch picks up the new family instructions
	await session.prompt("/btw SIDE_AFTER_SWITCH");
	assert.equal(requests.length, 4);
	assert.equal(systems(requests[3]).length, systems(requests[2]).length + 1);
	assert.deepEqual(systems(requests[3])[0], systems(requests[2])[0], "/btw after model switch must match the new parent leading system message");
	assert.equal(systems(requests[3]).slice(1).some((message) => message.sections?.provider_instructions), false);

	await session.setModel(runtime.getModel("fixture", "gemini-2.5-pro"));
	await session.prompt("THIRD_GOOGLE");
	assert.equal(systems(requests[4])[0].sections.provider_instructions, bundled("google"));

	await session.setModel(runtime.getModel("fixture", "other-model"));
	await session.prompt("FOURTH_OTHER");
	assert.equal(systems(requests[5])[0].sections.provider_instructions, undefined);

	// Override files in PI_CODING_AGENT_DIR/providers/<family>.md take precedence; empty file disables injection
	mkdirSync(join(root, "providers"), { recursive: true });
	writeFileSync(join(root, "providers", "openai.md"), "CUSTOM_OPENAI_RULE\n");
	writeFileSync(join(root, "providers", "anthropic.md"), "   \n");

	await session.setModel(runtime.getModel("fixture", "gpt-5.4"));
	await session.prompt("FIFTH_CUSTOM_OPENAI");
	assert.equal(systems(requests[6])[0].sections.provider_instructions, "CUSTOM_OPENAI_RULE");

	await session.setModel(runtime.getModel("fixture", "claude-opus-4-6"));
	await session.prompt("SIXTH_EMPTY_ANTHROPIC");
	assert.equal(systems(requests[7])[0].sections.provider_instructions, undefined);

	await dispose(session);

	// Reverse load order ([btw, providerInstructions]) and graceful /btw error handling on invalid emitted path
	const notifications = [];
	const badLoader = new DefaultResourceLoader({
		cwd: root, agentDir: root, settingsManager,
		noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
		extensionFactories: [
			btw,
			providerInstructions,
			(pi) => {
				pi.events.on("provider-instructions:extension-request", (req) => {
					req.add("");
					req.add("   ");
					req.add(join(root, "missing-provider-extension.ts"));
				});
			},
		],
	});
	await badLoader.reload();
	const { session: badSession } = await createAgentSession({
		cwd: root, agentDir: root, modelRuntime: runtime,
		model: runtime.getModel("fixture", "gpt-5.4"), thinkingLevel: "off",
		resourceLoader: badLoader, sessionManager: SessionManager.inMemory(root), settingsManager,
		tools: ["read"],
	});
	sessions.add(badSession);
	const extensionErrors = [];
	await badSession.bindExtensions({
		uiContext: {
			notify(message, level) { notifications.push({ message, level }); },
			custom: async () => {},
		},
		onError(error) { extensionErrors.push(error); },
	});
	await badSession.prompt("/btw FAIL_GRACEFULLY");
	assert.deepEqual(extensionErrors, [], "broken provider-instructions path must not surface as an unhandled extension error");
	assert.ok(
		notifications.some((item) => item.level === "error" && item.message.includes("Could not load BTW provider instructions")),
		"broken provider-instructions path must notify instead of rejecting unhandled",
	);
	await dispose(badSession);

	// 4. postinstall syncs global/AGENTS.md and global/providers/*.md authoritatively (including PI_CODING_AGENT_DIR & dangling symlinks) and registers AGENTS.md + providers/google.md in AGY rules.json
	const fakeHome = join(root, "home");
	mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
	const cleanHomeEnv = { ...process.env, HOME: fakeHome };
	delete cleanHomeEnv.PI_CODING_AGENT_DIR;

	execFileSync(process.execPath, [join(repoRoot, "scripts", "install-agents.mjs")], {
		env: cleanHomeEnv,
		stdio: "pipe",
	});
	assert.equal(
		readFileSync(join(fakeHome, ".pi", "agent", "AGENTS.md"), "utf8"),
		readFileSync(join(repoRoot, "global", "AGENTS.md"), "utf8"),
	);
	for (const family of ["openai", "anthropic", "google"]) {
		const synced = join(fakeHome, ".pi", "agent", "providers", `${family}.md`);
		assert.equal(existsSync(synced), true, `postinstall must sync ${family}.md`);
		assert.equal(
			readFileSync(synced, "utf8"),
			readFileSync(join(repoRoot, "global", "providers", `${family}.md`), "utf8"),
		);
	}
	const agyRules = JSON.parse(readFileSync(join(fakeHome, ".gemini", "config", "rules.json"), "utf8"));
	assert.deepEqual(agyRules, {
		entries: [
			{ path: join(fakeHome, ".pi", "agent", "AGENTS.md") },
			{ path: join(fakeHome, ".pi", "agent", "providers", "google.md") },
		],
	});

	// Second run is idempotent
	const secondRunOutput = execFileSync(process.execPath, [join(repoRoot, "scripts", "install-agents.mjs")], {
		env: cleanHomeEnv,
		encoding: "utf8",
	});
	assert.doesNotMatch(secondRunOutput, /synced ->|registered for AGY ->/);

	// Authoritative overwrite replaces local edits and dangling symlinks cleanly
	writeFileSync(join(fakeHome, ".pi", "agent", "providers", "openai.md"), "STALE_EDIT\n");
	rmSync(join(fakeHome, ".pi", "agent", "providers", "google.md"));
	symlinkSync(join(root, "nonexistent", "target.md"), join(fakeHome, ".pi", "agent", "providers", "google.md"));
	execFileSync(process.execPath, [join(repoRoot, "scripts", "install-agents.mjs")], {
		env: cleanHomeEnv,
		stdio: "pipe",
	});
	assert.equal(
		readFileSync(join(fakeHome, ".pi", "agent", "providers", "openai.md"), "utf8"),
		readFileSync(join(repoRoot, "global", "providers", "openai.md"), "utf8"),
	);
	assert.equal(lstatSync(join(fakeHome, ".pi", "agent", "providers", "google.md")).isSymbolicLink(), false);
	assert.equal(
		readFileSync(join(fakeHome, ".pi", "agent", "providers", "google.md"), "utf8"),
		readFileSync(join(repoRoot, "global", "providers", "google.md"), "utf8"),
	);

	// Custom PI_CODING_AGENT_DIR is honored by both install-agents.mjs and install.sh
	const customAgentDir = join(root, "custom-agent-dir");
	execFileSync(process.execPath, [join(repoRoot, "scripts", "install-agents.mjs")], {
		env: { ...cleanHomeEnv, PI_CODING_AGENT_DIR: customAgentDir },
		stdio: "pipe",
	});
	assert.equal(
		readFileSync(join(customAgentDir, "providers", "anthropic.md"), "utf8"),
		readFileSync(join(repoRoot, "global", "providers", "anthropic.md"), "utf8"),
	);

	const shellAgentDir = join(root, "shell-agent-dir");
	mkdirSync(join(shellAgentDir, "providers"), { recursive: true });
	symlinkSync(join(root, "nonexistent", "shell-target.md"), join(shellAgentDir, "providers", "google.md"));
	execFileSync("bash", [join(repoRoot, "scripts", "install.sh")], {
		env: { ...cleanHomeEnv, PI_CODING_AGENT_DIR: shellAgentDir },
		stdio: "pipe",
	});
	assert.equal(lstatSync(join(shellAgentDir, "providers", "google.md")).isSymbolicLink(), false);
	assert.equal(
		readFileSync(join(shellAgentDir, "providers", "google.md"), "utf8"),
		readFileSync(join(repoRoot, "global", "providers", "google.md"), "utf8"),
	);

	console.log("PASS provider-instructions: model-family routing, request-time injection, model switching, overrides, /btw shared prefix, and postinstall sync");
} finally {
	for (const session of sessions) await dispose(session);
	if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
	process.chdir(originalCwd);
	rmSync(root, { recursive: true, force: true });
}
