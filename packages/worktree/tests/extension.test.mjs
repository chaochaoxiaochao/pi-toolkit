import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const extensionUrl = pathToFileURL(
  join(import.meta.dirname, "..", "extensions", "worktree.ts"),
).href;

function sourceSession(path, cwd) {
  const timestamp = new Date().toISOString();
  writeFileSync(path, [
    JSON.stringify({ type: "session", version: 3, id: "source", timestamp, cwd }),
    JSON.stringify({ type: "message", id: "history-1", parentId: null, timestamp, message: { role: "user", content: "preserve me", timestamp: Date.now() } }),
    "",
  ].join("\n"));
}

async function fixture({ cancelled = false, switchError, customSessionDir = true, deferExec = false, alreadyActive = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pi-worktree-extension-"));
  const cwd = join(root, "repo");
  const worktree = join(root, "feature");
  const sessions = join(root, "sessions");
  mkdirSync(cwd);
  mkdirSync(worktree);
  mkdirSync(sessions);
  const source = join(sessions, "source.jsonl");
  sourceSession(source, cwd);

  const handlers = {};
  const sent = [];
  const sessionMessages = [];
  const notifications = [];
  const execCalls = [];
  let releaseExec;
  let markExecStarted;
  const execStarted = new Promise(resolve => { markExecStarted = resolve; });
  const listeners = {};
  const pi = {
    events: {
      on(event, handler) { (listeners[event] ??= []).push(handler); },
      emit(event, data) { for (const handler of listeners[event] ?? []) handler(data); },
    },
    on(event, handler) { handlers[event] = handler; },
    registerCommand(name, command) { handlers[`command:${name}`] = command.handler; },
    registerTool(tool) { handlers.tool = tool; },
    async exec(command, args, options) {
      execCalls.push({ command, args, options });
      assert.equal(options.cwd, ctx.cwd);
      markExecStarted();
      if (deferExec) await new Promise(resolve => { releaseExec = resolve; });
      return {
        code: 0,
        stdout: JSON.stringify({ status: alreadyActive ? "already-active" : "created", path: alreadyActive ? cwd : worktree, branch: "feature", dirty: false }),
        stderr: "",
      };
    },
    sendUserMessage(message, options) { sent.push({ message, options }); },
  };

  const extension = (await import(`${extensionUrl}?test=${Math.random()}`)).default;
  extension(pi);

  let switchedTo;
  const model = { provider: "agy", id: "gemini-4-neon" };
  const next = {
    model: { ...model },
    sessionManager: {},
    async sendMessage(message, options) { sessionMessages.push({ message, options }); },
  };
  const replacement = { ...pi, async setModel(model) { next.model = model; return true; } };
  const ctx = {
    cwd,
    model,
    sessionManager: {
      getSessionFile: () => source,
      usesDefaultSessionDir: () => !customSessionDir,
      getSessionDir: () => sessions,
    },
    ui: { notify: (message, type) => notifications.push({ message, type }) },
    async waitForIdle() {},
    async switchSession(path, options) {
      switchedTo = path;
      if (cancelled) return { cancelled: true };
      if (switchError) throw switchError;
      next.ui = ctx.ui;
      const reload = (await import(`${extensionUrl}?replacement=${Math.random()}`)).default;
      reload(replacement);
      await handlers.session_start({ reason: "resume" }, next);
      await options.withSession(next);
      return { cancelled: false };
    },
  };

  return {
    root, cwd, worktree, sessions, handlers, sent, sessionMessages, notifications, execCalls, ctx, pi, next, replacement,
    execStarted,
    releaseExec: () => releaseExec(),
    switchedTo: () => switchedTo,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

async function schedule(f) {
  const result = await f.handlers.tool.execute(
    "call-1",
    { name: "feature" },
    new AbortController().signal,
    undefined,
    f.ctx,
  );
  assert.equal(result.details.switch, "scheduled");
  assert.equal(result.terminate, true);
  assert.equal(f.handlers.tool.executionMode, "sequential");
}

test("enter_worktree defers, forks the current session, and switches automatically", async () => {
  const f = await fixture();
  try {
    const original = readFileSync(join(f.sessions, "source.jsonl"), "utf8");
    await schedule(f);
    await f.handlers.agent_settled({ aborted: false });
    assert.deepEqual(f.sent, [{
      message: "/worktree __enter_worktree_pending__",
      options: { expandPromptTemplates: true },
    }]);

    const internalArg = f.sent[0].message.slice("/worktree ".length);
    await f.handlers["command:worktree"](internalArg, f.ctx);

    const target = f.switchedTo();
    assert.ok(target);
    assert.equal(dirname(target), f.sessions, "custom session directory is preserved");
    const header = JSON.parse(readFileSync(target, "utf8").split("\n")[0]);
    assert.equal(header.cwd, f.worktree);
    assert.equal(header.parentSession, join(f.sessions, "source.jsonl"));
    assert.match(readFileSync(target, "utf8"), /"id":"history-1"/);
    assert.equal(readFileSync(join(f.sessions, "source.jsonl"), "utf8"), original, "forking must not alter the source session");
    assert.deepEqual(f.sessionMessages, [{
      message: {
        customType: "worktree-switch",
        content: `✓ 已进入 worktree：${f.worktree}\nBranch: feature\n\n在worktree继续任务`,
        display: true,
        details: { status: "created", path: f.worktree, branch: "feature", dirty: false },
      },
      options: { triggerTurn: true, deliverAs: "followUp" },
    }]);
  } finally {
    f.cleanup();
  }
});

test("resume refreshes only the original provider and selects its new catalog entry before continuing", async t => {
  const f = await fixture();
  t.after(f.cleanup);
  f.next.model = { provider: "fallback", id: f.ctx.model.id };
  const fresh = { ...f.ctx.model };
  const calls = [];
  f.next.modelRegistry = {
    async refresh(options) {
      calls.push([options.providers, options.allowNetwork]);
      return { aborted: false, errors: new Map() };
    },
    find(provider, id) { calls.push([provider, id]); return fresh; },
  };
  await f.handlers["command:worktree"]("start feature", f.ctx);
  assert.deepEqual(calls, [[["agy"], false], ["agy", "gemini-4-neon"]]);
  assert.equal(f.next.model, fresh);
  assert.equal(f.sessionMessages.length, 1);
  assert.equal(f.sessionMessages[0].options.triggerTurn, true);
  assert.equal(f.execCalls.length, 1);
});

for (const failure of ["missing", "refresh error", "refused", "still wrong", "manual selection"]) {
  test(`resume pauses without a follow-up on ${failure}`, async t => {
    const f = await fixture();
    t.after(f.cleanup);
    f.next.model = failure === "missing" ? undefined : { ...f.ctx.model, id: "other" };
    f.next.modelRegistry = {
      async refresh() {
        if (failure === "refresh error") throw new Error("offline");
        if (failure === "manual selection") f.next.model = { provider: "user", id: "choice" };
        return { aborted: false, errors: new Map() };
      },
      find() { return failure === "missing" ? undefined : f.ctx.model; },
    };
    if (failure === "refused" || failure === "still wrong") {
      f.replacement.setModel = async () => failure === "still wrong";
    }
    await f.handlers["command:worktree"]("start feature", f.ctx);
    assert.ok(existsSync(f.switchedTo()));
    assert.deepEqual(f.sessionMessages, []);
    assert.match(f.notifications[0].message, /agy\/gemini-4-neon.*\/model/);
  });
}

test("the ACP bridge shares the Agent tool: schedules the same switch and reports it", async () => {
  const f = await fixture();
  try {
    let bound;
    let scheduled = 0;
    f.pi.events.emit("worktree:acp-request", { bind: tool => { bound = tool; }, onScheduled: () => { scheduled += 1; } });
    assert.equal(bound.name, "enter_worktree");
    assert.equal(bound.parameters, f.handlers.tool.parameters);
    const text = await bound.call({ name: "feature", base: "main" }, f.ctx);
    assert.match(text, /当前 Agent run 结束后会自动切换/);
    assert.equal(scheduled, 1);
    assert.deepEqual(f.execCalls[0].args, ["create", "--json", "--base", "main", "feature"]);
    await assert.rejects(bound.call({ name: "feature" }, f.ctx), /已有 worktree 切换正在处理/);
    await f.handlers.agent_settled({ aborted: false });
    await f.handlers["command:worktree"](f.sent[0].message.slice("/worktree ".length), f.ctx);
    assert.equal(JSON.parse(readFileSync(f.switchedTo(), "utf8").split("\n")[0]).cwd, f.worktree);
  } finally {
    f.cleanup();
  }
});

test("the ACP bridge does not schedule anything when already active", async () => {
  const f = await fixture({ alreadyActive: true });
  try {
    let bound;
    let scheduled = 0;
    f.pi.events.emit("worktree:acp-request", { bind: tool => { bound = tool; }, onScheduled: () => { scheduled += 1; } });
    assert.match(await bound.call({ name: "feature" }, f.ctx), /无需切换/);
    assert.equal(scheduled, 0);
    await f.handlers.agent_settled({ aborted: false });
    assert.deepEqual(f.sent, []);
  } finally {
    f.cleanup();
  }
});

test("public /worktree forwards --base to the CLI and switches", async () => {
  const f = await fixture();
  try {
    await f.handlers["command:worktree"]("start feature --base main", f.ctx);
    assert.match(f.execCalls[0].command, /packages\/worktree\/bin\/pi-worktree$/);
    assert.deepEqual(f.execCalls[0].args, ["create", "--json", "--base", "main", "feature"]);
    assert.equal(f.execCalls[0].options.cwd, f.cwd);
    assert.ok(f.switchedTo());
  } finally {
    f.cleanup();
  }
});

test("already-active keeps the current session and allows the Agent to continue, including from a subdirectory", async () => {
  const f = await fixture({ alreadyActive: true });
  try {
    f.ctx.cwd = join(f.cwd, "nested");
    const result = await f.handlers.tool.execute("active", { name: "feature" }, new AbortController().signal, undefined, f.ctx);
    assert.equal(result.structuredContent.switch, "already-active");
    assert.notEqual(result.terminate, true);
    assert.match(result.content[0].text, /继续/);
    await f.handlers.agent_settled({ aborted: false });
    assert.deepEqual(f.sent, []);
    await f.handlers["command:worktree"]("start feature", f.ctx);
    assert.equal(f.switchedTo(), undefined);
    assert.equal(f.sessionMessages.length, 0);
    assert.match(readFileSync(join(f.sessions, "source.jsonl"), "utf8"), /preserve me/);
  } finally { f.cleanup(); }
});

test("aborted agent settlement discards the scheduled switch", async () => {
  const f = await fixture();
  try {
    await schedule(f);
    await f.handlers.agent_settled({ aborted: true });
    assert.equal(f.sent.length, 0);
  } finally {
    f.cleanup();
  }
});

test("a user command cannot race an Agent tool that is still creating", async () => {
  const f = await fixture({ deferExec: true });
  try {
    const toolResult = f.handlers.tool.execute(
      "call-race",
      { name: "feature" },
      new AbortController().signal,
      undefined,
      f.ctx,
    );
    await f.execStarted;
    await f.handlers["command:worktree"]("start other", f.ctx);
    assert.equal(f.execCalls.length, 1);
    assert.equal(f.switchedTo(), undefined);
    assert.equal(f.notifications.at(-1).type, "warning");
    f.releaseExec();
    await toolResult;
    await f.handlers.agent_settled({ aborted: true });
  } finally {
    f.cleanup();
  }
});

test("cancelling session replacement deletes the derived session", async () => {
  const f = await fixture({ cancelled: true });
  try {
    await schedule(f);
    await f.handlers.agent_settled({ aborted: false });
    await f.handlers["command:worktree"]("__enter_worktree_pending__", f.ctx);

    assert.equal(existsSync(f.switchedTo()), false);
    assert.match(f.notifications.at(-1).message, /切换已取消/);
    assert.equal(f.notifications.at(-1).type, "warning");
  } finally {
    f.cleanup();
  }
});

test("a replacement error does not delete a session that may already be active", async () => {
  const f = await fixture({ switchError: new Error("host rebind failed") });
  try {
    await schedule(f);
    await f.handlers.agent_settled({ aborted: false });
    await assert.rejects(
      f.handlers["command:worktree"]("__enter_worktree_pending__", f.ctx),
      /host rebind failed/,
    );
    assert.equal(existsSync(f.switchedTo()), true);
  } finally {
    f.cleanup();
  }
});
