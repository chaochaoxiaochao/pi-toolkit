import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { after, test } from "node:test";
import "./runtime.mjs";

const { createAgentSession, DefaultResourceLoader, FooterComponent, initTheme, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
initTheme();
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { KeybindingsManager: TuiKeybindingsManager, TUI_KEYBINDINGS } = await import("@earendil-works/pi-tui");
const { default: register } = await import(new URL("../extensions/background-tasks.ts", import.meta.url).href);
const { BackgroundPanel } = await import(new URL("../src/panel.ts", import.meta.url).href);
const { formatShortcutLabel, parseShortcutKey, readShortcuts } = await import(new URL("../src/settings.ts", import.meta.url).href);
const { BackgroundFooter, WIDGET_KEY } = await import(new URL("../src/widget.ts", import.meta.url).href);
const { fixture, flush } = await import("./helpers.mjs");

const root = mkdtempSync(join(tmpdir(), "pi-bg-shortcuts-"));
after(() => rmSync(root, { recursive: true, force: true }));

function makeConfigDir(config) {
	const dir = mkdtempSync(join(root, "case-"));
	if (config !== undefined) {
		writeFileSync(join(dir, "background-tasks.json"), typeof config === "string" ? config : JSON.stringify(config));
	}
	return dir;
}

async function waitFor(check, label, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await delay(10);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

test("readShortcuts handles defaults, custom keys, disable values, invalid inputs, and self-collisions", () => {
	assert.deepEqual(readShortcuts(makeConfigDir(undefined)), { togglePanel: "alt+j", moveToBackground: "alt+g" });
	assert.deepEqual(readShortcuts(makeConfigDir("{")), { togglePanel: "alt+j", moveToBackground: "alt+g" });
	assert.deepEqual(readShortcuts(makeConfigDir({ shortcuts: "alt+b" })), { togglePanel: "alt+j", moveToBackground: "alt+g" });

	assert.deepEqual(
		readShortcuts(makeConfigDir({ shortcuts: { togglePanel: " Alt+B ", moveToBackground: "Ctrl+Shift+PageUp" } })),
		{ togglePanel: "alt+b", moveToBackground: "ctrl+shift+pageUp" },
	);
	assert.equal(parseShortcutKey("f6"), "f6");
	assert.equal(parseShortcutKey("alt++"), "alt++");
	assert.equal(parseShortcutKey("ctrl+/"), "ctrl+/");
	assert.equal(parseShortcutKey("alt+alt+j"), undefined);
	assert.equal(parseShortcutKey("bogus+j"), undefined);

	for (const disabled of [null, false, "", "   ", []]) {
		assert.deepEqual(
			readShortcuts(makeConfigDir({ shortcuts: { togglePanel: disabled, moveToBackground: disabled } })),
			{ togglePanel: null, moveToBackground: null },
		);
	}

	for (const invalid of ["not-a-key", "alt+alt+j", 42, ["alt+b"], {}]) {
		assert.deepEqual(
			readShortcuts(makeConfigDir({ shortcuts: { togglePanel: invalid, moveToBackground: invalid } })),
			{ togglePanel: "alt+j", moveToBackground: "alt+g" },
		);
	}

	// Explicit togglePanel wins over defaulted moveToBackground.
	const panelWinsDefault = readShortcuts(makeConfigDir({ shortcuts: { togglePanel: "alt+g" } }));
	assert.equal(panelWinsDefault.togglePanel, "alt+g");
	assert.equal(panelWinsDefault.moveToBackground, null);
	assert.match(panelWinsDefault.conflict, /conflicts/);

	// Explicit moveToBackground wins over defaulted togglePanel.
	const bgWinsDefault = readShortcuts(makeConfigDir({ shortcuts: { moveToBackground: "alt+j" } }));
	assert.equal(bgWinsDefault.togglePanel, null);
	assert.equal(bgWinsDefault.moveToBackground, "alt+j");
	assert.match(bgWinsDefault.conflict, /conflicts/);

	// Equivalent modifier permutations also collide cleanly.
	const sameBoth = readShortcuts(makeConfigDir({ shortcuts: { togglePanel: "alt+ctrl+b", moveToBackground: "ctrl+alt+b" } }));
	assert.equal(sameBoth.togglePanel, "alt+ctrl+b");
	assert.equal(sameBoth.moveToBackground, null);
	assert.match(sameBoth.conflict, /conflicts/);

	assert.equal(formatShortcutLabel("alt+j"), "Alt+J");
	assert.equal(formatShortcutLabel("alt+g"), "Alt+G");
	assert.equal(formatShortcutLabel("ctrl+shift+pageUp"), "Ctrl+Shift+PageUp");
	assert.equal(formatShortcutLabel("f6"), "F6");
	assert.equal(formatShortcutLabel("alt++"), "Alt++");
});

test("BackgroundPanel and BackgroundFooter reflect custom and disabled togglePanel shortcuts", async () => {
	const theme = { fg: (_color, text) => text, bold: (text) => text };
	const keys = new TuiKeybindingsManager(TUI_KEYBINDINGS);
	const f = fixture();
	try {
		f.tasks.start({ command: "echo ok" }, f.root);
		let closedCustom = 0;
		const customPanel = new BackgroundPanel(f.tasks, f.clock, theme, keys, () => {}, () => closedCustom++, "alt+b");
		customPanel.handleInput("\x1bj"); // Alt+J must NOT close when remapped to Alt+B
		assert.equal(closedCustom, 0);
		customPanel.handleInput("\x1bb"); // Alt+B closes
		assert.equal(closedCustom, 1);

		let closedDisabled = 0;
		const disabledPanel = new BackgroundPanel(f.tasks, f.clock, theme, keys, () => {}, () => closedDisabled++, null);
		disabledPanel.handleInput("\x1bj"); // Alt+J must NOT close when disabled
		assert.equal(closedDisabled, 0);
		disabledPanel.handleInput("\x1b"); // Esc still closes
		assert.equal(closedDisabled, 1);
	} finally {
		await f.close();
	}

	const statuses = new Map([[WIDGET_KEY, "1 shell"]]);
	const native = {
		render: () => ["path", "usage model", [...statuses.values()].join(" ")],
		invalidate() {},
	};
	let opened = 0;
	const customFooter = new BackgroundFooter(native, theme, () => statuses, () => false, () => opened++, () => {}, "Alt+B");
	assert.equal(customFooter.render(120).at(-1), "1 shell · Alt+B");

	const disabledFooter = new BackgroundFooter(native, theme, () => statuses, () => false, () => opened++, () => {}, null);
	assert.equal(disabledFooter.render(120).at(-1), "1 shell");
	assert.equal(disabledFooter.handleMouse({ type: "click", button: "left", x: 2, y: 2 }).handled, true);
	assert.equal(opened, 1);
	statuses.set("codex-edit", "editor: edit");
	assert.equal(disabledFooter.render(120).at(-1), "editor: edit · 1 shell");
});

test("extension registers custom or disabled shortcuts and updates tool text, hints, and collision notices", async () => {
	const theme = { fg: (_color, text) => text, bold: (text) => text };

	async function setup(config) {
		const f = fixture();
		const dir = makeConfigDir(config);
		const handlers = new Map();
		const shortcuts = new Map();
		const tools = new Map();
		const notices = [];
		const statuses = new Map();
		let footer;
		const native = Object.assign(Object.create(FooterComponent.prototype), {
			render: () => ["path", "usage", ...(statuses.size ? [[...statuses.values()].join(" ")] : [])],
			invalidate() {},
		});
		const container = { children: [native] };
		const tui = { children: [container], requestRender() {} };
		const ctx = {
			cwd: f.root, mode: "tui", hasUI: true, isIdle: () => true, hasPendingMessages: () => false,
			sessionManager: { getSessionId: () => "shortcut-fixture", getSessionFile: () => undefined },
			ui: {
				setWidget(_key, factory) { if (factory) factory(tui, theme); },
				setFooter(factory) { footer = factory ? factory(tui, theme, { getExtensionStatuses: () => statuses }) : undefined; },
				custom() { return Promise.resolve(); },
				setStatus(key, value) { if (value === undefined) statuses.delete(key); else statuses.set(key, value); },
				notify(message, level) { notices.push({ message, level }); },
			},
		};
		register({
			on(name, handler) {
				const list = handlers.get(name) ?? [];
				list.push(handler);
				handlers.set(name, list);
			},
			registerTool(tool) { tools.set(tool.name, tool); },
			registerShortcut(key, def) { shortcuts.set(key, def); },
			sendMessage() {},
		}, { operations: f.operations, clock: f.clock, logRoot: f.root, agentDir: dir });
		for (const h of handlers.get("session_start") ?? []) await h({}, ctx);
		return { f, shortcuts, tools, notices, statuses, ctx, get footer() { return footer; }, async close() {
			const closing = Promise.all((handlers.get("session_shutdown") ?? []).map((h) => h({}, ctx)));
			for (const call of f.calls) call.resolve();
			await closing;
			await f.close();
		} };
	}

	// Custom shortcuts
	const custom = await setup({ shortcuts: { togglePanel: "alt+b", moveToBackground: "alt+m" } });
	try {
		assert.deepEqual([...custom.shortcuts.keys()].sort(), ["alt+b", "alt+m"]);
		const bash = custom.tools.get("bash");
		assert.match(bash.parameters.properties.description.description, /Alt\+B inspector/);

		const fg = bash.execute("fg-1", { command: "sleep 10" }, undefined, undefined, custom.ctx);
		await flush();
		const partial = bash.renderResult(
			{ content: [{ type: "text", text: "running" }] },
			{ isPartial: true, expanded: false },
			theme,
			{ args: { command: "sleep 10" }, state: {}, showImages: false },
		);
		assert.match(partial.render(80).join("\n"), /Alt\+M to move to background/);

		await custom.shortcuts.get("alt+m").handler(custom.ctx);
		const promoted = await fg;
		assert.match(promoted.content[0].text, /requested via Alt\+M/);
		assert.equal(custom.footer.render(120).at(-1), "1 shell · Alt+B");
		assert.equal(custom.notices.length, 0);
	} finally { await custom.close(); }

	// Disabled shortcuts
	const disabled = await setup({ shortcuts: { togglePanel: null, moveToBackground: [] } });
	try {
		assert.deepEqual([...disabled.shortcuts.keys()], []);
		const bash = disabled.tools.get("bash");
		assert.match(bash.parameters.properties.description.description, /background shells inspector/);

		const fg = bash.execute("fg-2", { command: "sleep 10" }, undefined, undefined, disabled.ctx);
		await flush();
		const partial = bash.renderResult(
			{ content: [{ type: "text", text: "running" }] },
			{ isPartial: true, expanded: false },
			theme,
			{ args: { command: "sleep 10" }, state: {}, showImages: false },
		);
		assert.doesNotMatch(partial.render(80).join("\n"), /move to background/);
		disabled.f.calls[0].resolve(0);
		await fg;
	} finally { await disabled.close(); }

	// Self-collision warns user instead of silently overwriting
	const collided = await setup({ shortcuts: { togglePanel: "alt+g" } });
	try {
		assert.deepEqual([...collided.shortcuts.keys()], ["alt+g"]);
		assert.equal(collided.notices.length, 1);
		assert.equal(collided.notices[0].level, "warning");
		assert.match(collided.notices[0].message, /conflicts/);
	} finally { await collided.close(); }
});

test("real Pi with alt+j bound to tui.altScreen.halfPageDown avoids conflict when remapped or disabled", { timeout: 30000 }, async () => {
	const userKeybindings = {
		"tui.altScreen.halfPageDown": "alt+j",
		"tui.altScreen.halfPageUp": "alt+k",
	};

	async function createSessionWithConfig(bgConfig, providerId, onRequest) {
		const directory = mkdtempSync(join(root, `${providerId}-`));
		writeFileSync(join(directory, "keybindings.json"), JSON.stringify(userKeybindings));
		if (bgConfig !== undefined) {
			writeFileSync(join(directory, "background-tasks.json"), JSON.stringify(bgConfig));
		}
		const modelRuntime = await ModelRuntime.create({
			authPath: join(directory, "auth.json"),
			modelsPath: join(directory, "models.json"),
			refreshOnCreate: false,
		});
		modelRuntime.registerProvider(providerId, {
			name: `Offline ${providerId}`,
			baseUrl: "http://127.0.0.1:1",
			api: providerId,
			apiKey: "fixture-not-a-secret",
			models: [{
				id: "deterministic", name: "Offline fixture", reasoning: false, input: ["text"],
				contextWindow: 128000, maxTokens: 4096,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			}],
			streamSimple: onRequest ?? (() => { throw new Error("No model request expected"); }),
		});
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: "off" });
		const resourceLoader = new DefaultResourceLoader({
			cwd: directory, agentDir: directory, settingsManager,
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
			extensionFactories: [(pi) => register(pi, { agentDir: directory })],
		});
		await resourceLoader.reload();
		const created = await createAgentSession({
			cwd: directory, agentDir: directory, modelRuntime,
			model: modelRuntime.getModel(providerId, "deterministic"),
			thinkingLevel: "off", resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(directory),
		});
		return { directory, session: created.session, resolvedKeybindings: userKeybindings };
	}

	// 1. Control: default config triggers the exact Issue #40 conflict warning.
	const control = await createSessionWithConfig(undefined, "bg-kb-control");
	try {
		control.session.extensionRunner.getShortcuts(control.resolvedKeybindings);
		const diagnostics = control.session.extensionRunner.getShortcutDiagnostics();
		assert.equal(diagnostics.length, 1);
		assert.match(diagnostics[0].message, /'alt\+j' is built-in shortcut for tui\.altScreen\.halfPageDown/);
	} finally {
		control.session.dispose();
	}

	// 2. Remapped: zero shortcut conflicts, alt+j stays free, remapped alt+m promotes a real foreground shell.
	const requests = [], bashResults = [];
	const remapped = await createSessionWithConfig(
		{ shortcuts: { togglePanel: "alt+b", moveToBackground: "alt+m" } },
		"bg-kb-remapped",
		(model, context) => {
			requests.push(JSON.stringify(context.messages));
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const message = requests.length === 1
					? {
						role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
						stopReason: "toolUse",
						content: [{
							type: "toolCall", id: "fg-remap", name: "bash",
							arguments: { command: `printf 'REMAP_OK\\n'; printf '%s' "$$" > pid.txt; while [ ! -f release ]; do sleep 0.02; done` },
						}],
						usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
					}
					: {
						role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
						stopReason: "stop",
						content: [{ type: "text", text: `REPLY_${requests.length}` }],
						usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
					};
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		},
	);
	try {
		remapped.session.subscribe((event) => {
			if (event.type === "tool_execution_end" && event.toolName === "bash") bashResults.push(event.result);
		});
		await remapped.session.bindExtensions({ mode: "tui" });
		const shortcuts = remapped.session.extensionRunner.getShortcuts(remapped.resolvedKeybindings);
		assert.deepEqual(remapped.session.extensionRunner.getShortcutDiagnostics(), []);
		assert.equal(shortcuts.has("alt+j"), false);
		assert.equal(shortcuts.has("alt+g"), false);
		assert.ok(shortcuts.has("alt+b"));
		assert.ok(shortcuts.has("alt+m"));

		const prompting = remapped.session.prompt("Run command and move with remapped shortcut.");
		await waitFor(() => existsSync(join(remapped.directory, "pid.txt")), "pid file");
		await shortcuts.get("alt+m").handler();
		await prompting;

		assert.equal(bashResults.length, 1);
		assert.equal(bashResults[0].structuredContent.backgrounded_reason, "manual");
		assert.match(bashResults[0].content[0].text, /requested via Alt\+M/);
		writeFileSync(join(remapped.directory, "release"), "go");
		await waitFor(() => requests.length === 3 && remapped.session.isIdle, "completion wake");
		assert.equal(readFileSync(bashResults[0].structuredContent.task.log_path, "utf8"), "REMAP_OK\n");
	} finally {
		await remapped.session.abort();
		await remapped.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
		remapped.session.dispose();
	}

	// 3. Disabled: zero conflicts and no extension shortcuts registered.
	const disabled = await createSessionWithConfig(
		{ shortcuts: { togglePanel: null, moveToBackground: [] } },
		"bg-kb-disabled",
	);
	try {
		const shortcuts = disabled.session.extensionRunner.getShortcuts(disabled.resolvedKeybindings);
		assert.deepEqual(disabled.session.extensionRunner.getShortcutDiagnostics(), []);
		assert.equal(shortcuts.size, 0);
	} finally {
		disabled.session.dispose();
	}
});
