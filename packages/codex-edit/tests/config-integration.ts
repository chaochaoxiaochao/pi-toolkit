import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import registerCodexEdit from "../extensions/codex-edit.ts";

async function editor(tools = ["read", "bash", "edit", "write"]) {
  let active = [...tools];
  let setActiveCalls = 0;
  let tool;
  let status;
  const handlers = new Map();
  await registerCodexEdit({
    registerTool(definition) { tool = definition; },
    on(event, handler) { handlers.set(event, handler); },
    getActiveTools() { return active; },
    setActiveTools(next) { setActiveCalls++; active = next; },
  });
  return {
    tool,
    active: () => active,
    setActive: (next) => { active = [...next]; },
    setActiveCalls: () => setActiveCalls,
    status: () => status,
    async start(model, cwd) {
      await handlers.get("session_start")({}, {
        model, cwd, hasUI: true,
        ui: { setStatus(key, value) { assert.equal(key, "codex-edit"); status = value; } },
      });
    },
    async select(model) {
      await handlers.get("model_select")({ model }, { hasUI: false });
    },
    async tree(model, hasUI = true) {
      await handlers.get("session_tree")({}, {
        model,
        hasUI,
        ui: { setStatus(key, value) { assert.equal(key, "codex-edit"); status = value; } },
      });
    },
  };
}

async function verifyRealNavigateTree(agentDir, allowedModelId) {
  const settings = { retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off" };
  const runtime = await ModelRuntime.create({
    // Provider registration refreshes credentials asynchronously, even during fixture cleanup.
    credentials: new InMemoryCredentialStore(),
    modelsPath: join(agentDir, "models.json"),
    refreshOnCreate: false,
  });
  let turn = 0;
  function registerFixture(providerId, api, modelId) {
    runtime.registerProvider(providerId, {
      name: providerId,
      api,
      apiKey: "not-secret",
      baseUrl: "http://127.0.0.1:1",
      models: [{
        id: modelId,
        name: modelId,
        reasoning: false,
        input: ["text"],
        contextWindow: 128000,
        maxTokens: 4096,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }],
      streamSimple(model) {
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const message = {
            role: "assistant",
            api: model.api,
            provider: model.provider,
            model: model.id,
            timestamp: Date.now(),
            content: [{ type: "text", text: `reply-${++turn}` }],
            stopReason: "stop",
            usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          };
          stream.push({ type: "start", partial: message });
          stream.push({ type: "done", reason: "stop", message });
        });
        return stream;
      },
    });
  }
  registerFixture("non-codex-fixture", "claude-cage", "claude-opus-fixture");
  registerFixture("codex-fixture", "openai-codex-responses", allowedModelId);
  const claudeModel = runtime.getModel("non-codex-fixture", "claude-opus-fixture");
  const codexModel = runtime.getModel("codex-fixture", allowedModelId);

  async function openSession(initialModel) {
    const statuses = new Map();
    const settingsManager = SettingsManager.inMemory(settings);
    const loader = new DefaultResourceLoader({
      cwd: agentDir,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      extensionFactories: [registerCodexEdit],
    });
    await loader.reload();
    const manager = SessionManager.inMemory(agentDir);
    const { session, extensionsResult } = await createAgentSession({
      cwd: agentDir,
      agentDir,
      modelRuntime: runtime,
      model: initialModel,
      thinkingLevel: "off",
      resourceLoader: loader,
      sessionManager: manager,
      settingsManager,
    });
    assert.deepEqual(extensionsResult.errors, []);
    await session.bindExtensions({
      uiContext: {
        setStatus(key, value) { statuses.set(key, value); },
      },
    });
    return { session, manager, statuses };
  }

  // 1. Same-model /tree rollback on a non-Codex model must never activate apply_patch.
  {
    const { session, manager, statuses } = await openSession(claudeModel);
    try {
      assert.ok(session.getActiveToolNames().includes("edit"));
      assert.ok(!session.getActiveToolNames().includes("apply_patch"));
      assert.equal(statuses.get("codex-edit"), "editor: edit");

      await session.prompt("turn 1");
      const firstAssistantId = manager.getLeafId();
      await session.prompt("turn 2");
      const nav = await session.navigateTree(firstAssistantId);
      assert.equal(nav.cancelled, false);
      assert.ok(session.getActiveToolNames().includes("edit"));
      assert.ok(!session.getActiveToolNames().includes("apply_patch"));
      assert.equal(statuses.get("codex-edit"), "editor: edit");

      await session.prompt("turn 2 retried");
      const systemMessages = manager.getBranch()
        .filter((entry) => entry.type === "message" && entry.message.role === "system");
      assert.equal(systemMessages.length, 1, "same-model /tree rollback must not emit a mid-session system/tool delta");
      const addedTools = systemMessages.flatMap((entry) => (entry.message.toolsAdded ?? []).map((t) => t.name));
      assert.ok(!addedTools.includes("apply_patch"), "non-Codex branch must never append apply_patch to transcript");
    } finally {
      session.dispose();
    }
  }

  // 2. Cross-model /tree rollback: Codex -> switch to Claude -> /tree back to Codex turn.
  {
    const { session, manager, statuses } = await openSession(codexModel);
    try {
      assert.ok(session.getActiveToolNames().includes("apply_patch"));
      assert.ok(!session.getActiveToolNames().includes("edit"));
      await session.prompt("codex turn");
      const codexAssistantId = manager.getLeafId();

      await session.setModel(claudeModel);
      assert.ok(session.getActiveToolNames().includes("edit"));
      assert.ok(!session.getActiveToolNames().includes("apply_patch"));
      await session.prompt("claude turn");

      const nav = await session.navigateTree(codexAssistantId);
      assert.equal(nav.cancelled, false);
      assert.equal(session.model.id, claudeModel.id);
      assert.ok(session.getActiveToolNames().includes("edit"), "session_tree must restore edit for current non-Codex model");
      assert.ok(!session.getActiveToolNames().includes("apply_patch"));
      assert.equal(statuses.get("codex-edit"), "editor: edit");
    } finally {
      session.dispose();
    }
  }

  // 3. Reverse cross-model /tree rollback: Claude -> switch to Codex -> /tree back to Claude turn.
  {
    const { session, manager, statuses } = await openSession(claudeModel);
    try {
      await session.prompt("claude turn");
      const claudeAssistantId = manager.getLeafId();

      await session.setModel(codexModel);
      assert.ok(session.getActiveToolNames().includes("apply_patch"));
      await session.prompt("codex turn");

      const nav = await session.navigateTree(claudeAssistantId);
      assert.equal(nav.cancelled, false);
      assert.equal(session.model.id, codexModel.id);
      assert.ok(session.getActiveToolNames().includes("apply_patch"), "session_tree must restore apply_patch for current Codex model");
      assert.ok(!session.getActiveToolNames().includes("edit"));
      assert.equal(statuses.get("codex-edit"), "editor: apply_patch");
    } finally {
      session.dispose();
    }
  }
}

export default async function () {
  const agentDir = await mkdtemp(join(tmpdir(), "codex-edit-integration-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const configPath = join(agentDir, "codex-edit.json");
  const model = { id: "gpt-6.1-sol", api: "openai-codex-responses" };
  const nonCodexModel = { id: "claude-opus-fixture", api: "claude-cage" };
  try {
    await writeFile(configPath, JSON.stringify({ models: [model.id] }));
    const parent = await editor();
    const child = await editor();
    assert.equal(parent.tool.defaultActive, false, "apply_patch must opt out of activation on registration");
    for (const [session, cwd] of [[parent, "/parent-project"], [child, "/child-worktree"]]) {
      await session.start(model, cwd);
      assert.equal(session.status(), "editor: apply_patch");
      assert.deepEqual(session.active(), ["read", "bash", "write", "apply_patch"]);
      await session.select({ ...model, id: "gpt-5.6-sol" });
      assert.ok(session.active().includes("edit"), "user list must replace defaults");
      await session.select({ ...model, api: "openai-completions" });
      assert.ok(session.active().includes("edit"), "unsupported API must retain edit");
      await session.select(model);
      assert.ok(!session.active().includes("edit"));

      // No-op sync must skip redundant setActiveTools calls.
      const callsBeforeNoop = session.setActiveCalls();
      await session.tree(model);
      assert.equal(session.setActiveCalls(), callsBeforeNoop);
      assert.equal(session.status(), "editor: apply_patch");

      // session_tree must repair stale transcript tool restoration (single wrong tool or both tools).
      session.setActive(["read", "bash", "edit", "write"]);
      await session.tree(model);
      assert.deepEqual(session.active(), ["read", "bash", "write", "apply_patch"]);
      session.setActive(["read", "bash", "edit", "write", "apply_patch"]);
      await session.tree(nonCodexModel);
      assert.deepEqual(session.active(), ["read", "bash", "write", "edit"]);
      assert.equal(session.status(), "editor: edit");
    }
    await child.tool.execute("config-patch", {
      patch: "*** Begin Patch\n*** Add File: proof.txt\n+shared user config\n*** End Patch",
    }, undefined, undefined, { cwd: agentDir });
    assert.equal(await readFile(join(agentDir, "proof.txt"), "utf8"), "shared user config\n");

    const readonly = await editor(["read", "bash"]);
    await readonly.start(model, agentDir);
    assert.deepEqual(readonly.active(), ["read", "bash"]);

    await verifyRealNavigateTree(agentDir, model.id);

    await writeFile(configPath, JSON.stringify({ enabled: false }));
    const reloaded = await editor();
    await reloaded.start(model, agentDir);
    assert.equal(reloaded.status(), "editor: edit");
    assert.ok(!reloaded.active().includes("apply_patch"));
    assert.equal(reloaded.setActiveCalls(), 0, "disabled config with edit already active must not call setActiveTools");

    await writeFile(configPath, "{");
    await assert.rejects(editor(), (error) => error.message.includes(configPath));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(agentDir, { recursive: true, force: true });
  }
  console.log("Codex Edit user config: shared parent/child routing, defaultActive, session_tree/navigateTree, patch execution, read-only tools, reload and invalid-config checks passed");
}
