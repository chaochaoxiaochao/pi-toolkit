// Exercise the real SessionManager projection and actual provider input.
import "../../../packages/background-tasks/tests/runtime.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { default: btw, findRunningToolCall } = await import("../index.ts");

const root = mkdtempSync(join(tmpdir(), "btw-context-"));
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalCwd = process.cwd();
process.chdir(root);
process.env.PI_CODING_AGENT_DIR = root;
const settings = { retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off" };
writeFileSync(join(root, "settings.json"), JSON.stringify(settings));
writeFileSync(join(root, "AGENTS.md"), "PROJECT_RULE_MARKER");
const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: join(root, "models.json"), refreshOnCreate: false });
const requests = [];
const replies = [];
const sessions = new Set();
runtime.registerProvider("btw-fixture", {
  name: "Offline fixture", api: "btw-fixture", apiKey: "not-secret", baseUrl: "http://127.0.0.1:1",
  models: [{ id: "offline", name: "Offline", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  streamSimple(model, context) {
    requests.push(structuredClone(context));
    const reply = replies.shift() ?? { text: `ANSWER_${requests.length}`, stopReason: "stop" };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      const message = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content: [{ type: "text", text: reply.text }], stopReason: reply.stopReason, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      stream.push({ type: "start", partial: message });
      stream.push({ type: "done", reason: reply.stopReason, message });
    });
    return stream;
  },
});
// Minimal UI: capture the overlay so the test can trigger its real close flow.
const ui = { overlay: undefined, choices: [], notices: [] };
const uiContext = {
  theme: { fg: (_color, text) => text, bg: (_color, text) => text, bold: (text) => text },
  notify: (message, level) => ui.notices.push({ message, level }),
  select: async () => ui.choices.shift(),
  setStatus: () => {},
  custom: (factory, options) => {
    const handle = { setHidden() {}, focus() {}, hide() {}, isFocused: () => true };
    const keybindings = { matches: () => false };
    return Promise.resolve(factory({ requestRender() {} }, uiContext.theme, keybindings, () => {})).then((overlay) => {
      ui.overlay = overlay;
      options?.onHandle?.(handle);
      return new Promise(() => {});
    });
  },
};
async function create(manager, withUI = false) {
  const settingsManager = SettingsManager.inMemory(settings);
  const loader = new DefaultResourceLoader({ cwd: root, agentDir: root, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, extensionFactories: [btw] });
  await loader.reload();
  const { session, extensionsResult } = await createAgentSession({ cwd: root, agentDir: root, modelRuntime: runtime, model: runtime.getModel("btw-fixture", "offline"), thinkingLevel: "off", resourceLoader: loader, sessionManager: manager, settingsManager, tools: ["read", "bash", "edit", "write", "grep", "find", "ls"] });
  assert.deepEqual(extensionsResult.errors, []);
  sessions.add(session);
  await session.bindExtensions(withUI ? { uiContext } : {});
  return session;
}
async function dispose(session) {
  await session.abort();
  await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
  session.dispose();
  sessions.delete(session);
}
try {
  let command;
  btw({ registerCommand: (_, definition) => { command = definition; }, on() {} });
  for (const api of ["pi-acp", "antigravity-acp"]) {
    for (const args of ["", "question"]) {
      const notices = [];
      await command.handler(args, { model: { provider: "custom", api }, hasUI: true, ui: { notify: message => notices.push(message) } });
      assert.match(notices[0], /disabled for ACP/);
    }
  }
  const manager = SessionManager.inMemory(root);
  const parent = await create(manager);
  await parent.prompt("MAIN_CONTEXT");
  const mainMessages = structuredClone(parent.messages);
  await parent.prompt("/btw SIDE_FIRST");
  assert.equal(requests.length, 2);
  const systems = (request) => request.messages.filter((message) => message.role === "system");
  assert.deepEqual(systems(requests[1])[0], systems(requests[0])[0], "BTW must reuse the parent's leading system message unchanged");
  const sideSystem = systems(requests[1]).at(-1);
  assert.notEqual(sideSystem, systems(requests[1])[0], "BTW must patch the prompt with a later system message");
  assert.deepEqual(Object.keys(sideSystem.sections).sort(), ["addendum", "rules", "tools"], "BTW patch must change only tools, rules and the BTW addendum");
  assert.deepEqual(sideSystem.toolsRemoved.map((tool) => tool.name).sort(), ["bash", "edit", "write"], "BTW must remove the parent's write tools");
  assert.ok(!JSON.stringify(sideSystem).includes("PROJECT_RULE_MARKER"), "BTW patch must not resend the parent's project context");
  assert.ok(JSON.stringify(systems(requests[1])[0]).includes("PROJECT_RULE_MARKER"), "BTW must keep the parent's project context in the shared prefix");
  assert.match(sideSystem.sections.addendum, /Your only tools are: read, grep, find, ls\./, "BTW prompt must name the same tools the side session exposes");
  assert.doesNotMatch(sideSystem.sections.addendum, /\{\{tools\}\}/, "BTW prompt placeholder must be substituted");
  for (const text of ["MAIN_CONTEXT", "ANSWER_1", "SIDE_FIRST"]) assert.ok(JSON.stringify(requests[1].messages).includes(text), `first BTW request lost ${text}`);
  await parent.prompt("/btw SIDE_SECOND");
  assert.equal(requests.length, 3);
  for (const text of ["MAIN_CONTEXT", "SIDE_FIRST", "ANSWER_2", "SIDE_SECOND"]) assert.ok(JSON.stringify(requests[2].messages).includes(text), `continuous side session lost ${text}`);
  assert.deepEqual(parent.messages, mainMessages, "side messages must stay outside the main context");
  await dispose(parent);
  const restored = await create(manager);
  await restored.prompt("/btw SIDE_RESTORED");
  assert.equal(requests.length, 4);
  for (const text of ["MAIN_CONTEXT", "ANSWER_1", "SIDE_FIRST", "ANSWER_2", "SIDE_SECOND", "ANSWER_3", "SIDE_RESTORED"]) {
    assert.ok(JSON.stringify(requests[3].messages).includes(text), `restored BTW request lost ${text}`);
  }
  replies.push({ text: "PARTIAL_ANSWER", stopReason: "length" });
  await restored.prompt("/btw SIDE_TRUNCATED");
  const truncated = manager.getEntries().filter((entry) => entry.type === "custom" && entry.customType === "btw-thread-entry").at(-1);
  assert.match(truncated.data.answer, /^PARTIAL_ANSWER\n\n\[Response truncated: output token limit reached\]$/, "truncated BTW answer must be marked");
  await dispose(restored);

  // Summary: asked inside the side session, injected into main, and not added to the thread.
  const summaryManager = SessionManager.inMemory(root);
  const withUI = await create(summaryManager, true);
  await withUI.prompt("MAIN_FOR_SUMMARY");
  await withUI.prompt("/btw SUMMARY_SIDE_QUESTION");
  const beforeSummary = requests.length;
  replies.push({ text: "SUMMARY_TEXT", stopReason: "stop" }, { text: "MAIN_AFTER_SUMMARY", stopReason: "stop" });
  ui.choices.push("Inject summary into main chat");
  ui.overlay.onDismissCallback();
  for (let i = 0; i < 50 && !withUI.messages.some((message) => JSON.stringify(message).includes("MAIN_AFTER_SUMMARY")); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  const summaryRequest = requests[beforeSummary];
  for (const text of ["MAIN_FOR_SUMMARY", "SUMMARY_SIDE_QUESTION"]) assert.ok(JSON.stringify(summaryRequest.messages).includes(text), `summary request lost ${text}`);
  assert.deepEqual(systems(summaryRequest)[0], systems(requests[beforeSummary - 2])[0], "summary must reuse the parent's leading system message");
  assert.ok(withUI.messages.some((message) => message.role === "user" && JSON.stringify(message.content).includes("SUMMARY_TEXT")), "summary must be injected into main");
  const summaryEntries = summaryManager.getEntries().filter((entry) => entry.type === "custom" && entry.customType === "btw-thread-entry");
  assert.equal(summaryEntries.length, 1, "summary turn must not be recorded as a BTW thread entry");
  await dispose(withUI);

  // A truncated summary is refused and never injected.
  const cutManager = SessionManager.inMemory(root);
  const cut = await create(cutManager, true);
  await cut.prompt("MAIN_FOR_CUT");
  await cut.prompt("/btw CUT_SIDE_QUESTION");
  const mainBeforeCut = cut.messages.length;
  replies.push({ text: "HALF_SUMMARY", stopReason: "length" });
  ui.choices.push("Inject summary into main chat");
  ui.notices.length = 0;
  ui.overlay.onDismissCallback();
  for (let i = 0; i < 50 && !ui.notices.some((notice) => notice.level === "error"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(ui.notices.some((notice) => notice.level === "error" && /cut off/.test(notice.message)), "truncated summary must be reported");
  assert.equal(cut.messages.length, mainBeforeCut, "truncated summary must not be injected");
  await dispose(cut);

  // Parallel same-name tool calls match by toolCallId first, falling back to toolName.
  const calls = [
    { toolCallId: "tc-1", toolName: "read", args: "a.ts", status: "running" },
    { toolCallId: "tc-2", toolName: "read", args: "b.ts", status: "running" },
  ];
  const secondFinished = findRunningToolCall(calls, { toolCallId: "tc-2", toolName: "read" });
  assert.equal(secondFinished?.toolCallId, "tc-2");
  secondFinished.status = "error";
  const firstFinished = findRunningToolCall(calls, { toolName: "read" });
  assert.equal(firstFinished?.toolCallId, "tc-1");
  firstFinished.status = "done";
  assert.equal(findRunningToolCall(calls, { toolCallId: "tc-1", toolName: "read" }), undefined);

  console.log("PASS BTW provider input: shared prefix, minimal patch, main history, continuous side session, restored side history, main-context isolation, truncation marker, in-session summary, truncated summary refusal");
} finally {
  for (const session of sessions) await dispose(session);
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  process.chdir(originalCwd);
  rmSync(root, { recursive: true, force: true });
}
