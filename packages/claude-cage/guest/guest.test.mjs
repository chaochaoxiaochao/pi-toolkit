import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { cageAccount, cliEnvironment, createGuestService } from "./service.mjs";
import { createAssistantEventAssembler, readFrames, writeFrame } from "./protocol.mjs";

const usage = {
  input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const model = {
  id: "fixture", provider: "claude-cage", api: "claude-cage", baseUrl: "process://claude-cage",
  name: "Fixture", reasoning: true, input: ["text", "image"], contextWindow: 1_000_000, maxTokens: 10_000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  promptCache: { short: 300, long: 3600 },
};
const user = (content) => ({ role: "user", content, timestamp: 1 });

function doneMessage(model, content, reason = "stop") {
  return {
    role: "assistant", provider: model.provider, api: model.api, model: model.id,
    content, stopReason: reason, timestamp: Date.now(), usage,
    diagnostics: [{ type: "claude-code.turn-relay", details: { upstreamRequests: 1 } }],
  };
}

function fixtureUpstream() {
  const calls = [];
  const closes = [];
  return {
    calls, closes,
    async getClaudeStatus() { return { available: true, loggedIn: true, subscription: true, plan: "max" }; },
    async discoverClaudeModels() {
      return [{ ...model, provider: "upstream", api: "upstream", supportsAdaptiveThinking: true }];
    },
    modelFromDiscovery(entry) {
      const { supportsAdaptiveThinking: _supportsAdaptiveThinking, ...mapped } = entry;
      return mapped;
    },
    async *streamClaudeCode(requestModel, context, options) {
      calls.push({ model: requestModel, context, options });
      const output = doneMessage(requestModel, [], "pending");
      output.stopReason = "pending";
      yield { type: "start", partial: output };
      const last = context.messages.at(-1);
      if (last.content === "wait") {
        await new Promise((resolve) => options.signal.addEventListener("abort", resolve, { once: true }));
        options.signal.throwIfAborted();
      }
      if (last.content === "tool stall") {
        const block = { type: "toolCall", id: "toolu_1", name: "write", arguments: {} };
        output.content.push(block);
        yield { type: "toolcall_start", contentIndex: 0, partial: output };
        yield { type: "toolcall_delta", contentIndex: 0, delta: '{"path"', partial: output };
        yield { type: "error", reason: "error", error: { ...output, stopReason: "error",
          errorMessage: "Claude Code stream timed out" } };
        return;
      }
      const text = `reply:${typeof last.content === "string" ? last.content : "image"}`;
      const block = { type: "text", text: "" };
      output.content.push(block);
      yield { type: "text_start", contentIndex: 0, partial: output };
      const chunks = last.content === "slow-active" ? ["reply", ":", "slow", "-", "active"] : [text];
      for (const delta of chunks) {
        if (chunks.length > 1) await new Promise((resolve) => setTimeout(resolve, 15));
        block.text += delta;
        yield { type: "text_delta", contentIndex: 0, delta, partial: output };
      }
      yield { type: "text_end", contentIndex: 0, content: text, partial: output };
      const message = doneMessage(requestModel, [{ type: "text", text }]);
      yield { type: "done", reason: "stop", message };
    },
    async closeClaudeProcesses(sessionId) { closes.push(sessionId ?? "all"); },
  };
}

async function start(upstream, options) {
  const input = new PassThrough();
  const output = new PassThrough();
  const service = createGuestService(upstream, options);
  const running = service.run(input, output);
  const frames = readFrames(output)[Symbol.asyncIterator]();
  assert.deepEqual((await frames.next()).value, { type: "ready", version: 3, accountId: null, upstreamRevision: null });
  return { input, output, service, frames, running };
}

async function request(io, frame) {
  await writeFrame(io.input, frame);
  const responses = [];
  for (;;) {
    const { value, done } = await io.frames.next();
    assert.equal(done, false);
    responses.push(value);
    if (value.id === frame.id && (value.type === "value" || value.type === "error" ||
      (value.type === "event" && ["done", "error"].includes(value.event?.type)))) return responses;
  }
}

function assembled(responses) {
  const assembler = createAssistantEventAssembler();
  return responses.filter(({ type }) => type === "event").map(({ event }) => assembler.accept(event));
}

test("one stdio service handles metadata, full transcript, and append transcript", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session" });
  assert.deepEqual((await request(io, { id: 1, op: "status" })).at(-1).value,
    { available: true, loggedIn: true, subscription: true, plan: "max" });
  const discovered = (await request(io, { id: 2, op: "models" })).at(-1).value[0];
  assert.equal(discovered.id, "fixture");
  assert.deepEqual(discovered.promptCache, { short: 300, long: 3600 });
  assert.equal(discovered.compat.forceAdaptiveThinking, true);

  const image = { type: "image", mimeType: "image/png", data: "A".repeat(1024) };
  const firstMessages = [user([{ type: "text", text: "first" }, image])];
  const first = await request(io, {
    id: 3, op: "turn", model, transcript: { mode: "full", messages: firstMessages }, options: {},
  });
  const accepted = first.find(({ type }) => type === "accepted");
  assert.equal(typeof accepted.transcriptHash, "string");
  assert.equal(assembled(first).at(-1).message.content[0].text, "reply:image");

  const suffix = [doneMessage(model, [{ type: "text", text: "reply:image" }]), user("second")];
  const second = await request(io, {
    id: 4, op: "turn", model,
    transcript: { mode: "append", baseHash: accepted.transcriptHash, messages: suffix }, options: {},
  });
  assert.equal(assembled(second).at(-1).message.content[0].text, "reply:second");
  assert.deepEqual(upstream.calls[1].context.messages, [...firstMessages, ...suffix]);
  assert.equal(upstream.calls[0].options.sessionId, "session");
  assert.equal(upstream.calls[1].options.sessionId, "session");
  await writeFrame(io.input, { type: "cancel", id: 4 });
  assert.equal((await request(io, { id: 5, op: "status" })).at(-1).value.available, true);

  io.input.end();
  await io.running;
  assert(upstream.closes.includes("all"));
});

test("cache retention maps to Claude Code cache environment and none disables worker reuse", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session" });
  for (const [id, cacheRetention] of [[1, "short"], [2, "long"], [3, "none"]]) {
    const result = await request(io, {
      id, op: "turn", model, transcript: { mode: "full", messages: [user(`turn-${id}`)] },
      options: { cacheRetention },
    });
    assert.equal(assembled(result).at(-1).reason, "stop");
  }
  assert.equal(upstream.calls[0].options.env, undefined);
  assert.equal(upstream.calls[1].options.env.CLAUDE_CODE_PROMPT_CACHE_TTL, "1h");
  assert.equal(upstream.calls[1].options.env.DISABLE_PROMPT_CACHING, undefined);
  assert.equal(upstream.calls[2].options.env.CLAUDE_CODE_PROMPT_CACHE_TTL, undefined);
  assert.equal(upstream.calls[2].options.env.DISABLE_PROMPT_CACHING, "1");
  assert.equal(upstream.calls[2].options.cacheRetention, "none");
  io.input.end();
  await io.running;
});

test("clean cancellation invalidates transcript and keeps the stdio service usable", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session" });
  await writeFrame(io.input, {
    id: 1, op: "turn", model, transcript: { mode: "full", messages: [user("wait")] }, options: {},
  });
  assert.equal((await io.frames.next()).value.type, "accepted");
  assert.equal((await io.frames.next()).value.event.type, "start");
  await writeFrame(io.input, { type: "cancel", id: 1 });
  const cancelled = await io.frames.next();
  assert.equal(cancelled.value.type, "error");
  assert.match(cancelled.value.message, /cancelled/);
  assert.equal(cancelled.value.fatal, false);
  assert.equal(io.service.transcriptHash, undefined);

  const next = await request(io, {
    id: 2, op: "turn", model, transcript: { mode: "full", messages: [user("next")] }, options: {},
  });
  assert.equal(assembled(next).at(-1).reason, "stop");
  io.input.end();
  await io.running;
});

test("append hash mismatch is fatal before invoking upstream", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session" });
  const result = await request(io, {
    id: 1, op: "turn", model,
    transcript: { mode: "append", baseHash: "wrong", messages: [user("never")] }, options: {},
  });
  assert.equal(result.at(-1).fatal, true);
  assert.match(result.at(-1).message, /hashes differ/);
  assert.equal(upstream.calls.length, 0);
  await assert.rejects(io.running);
});

test("stream inactivity timeout closes its worker and returns a nonfatal operation error", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session", inactivityTimeoutMs: 50 });
  const result = await request(io, {
    id: 1, op: "turn", model,
    transcript: { mode: "full", messages: [user("wait")] }, options: {},
  });
  assert.equal(result.at(-1).fatal, false);
  assert.match(result.at(-1).message,
    /^Guest request timed out after no stream activity \(after \d+ ms, \d+ ms since start; 1 events, 0 tool-call JSON characters\)$/);
  assert(upstream.closes.includes("session"));
  io.input.end();
  await io.running;
});

test("upstream turn failures carry the guest's stream activity", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session" });
  const result = await request(io, {
    id: 1, op: "turn", model,
    transcript: { mode: "full", messages: [user("tool stall")] }, options: {},
  });
  const terminal = assembled(result).at(-1);
  assert.equal(terminal.error.errorMessage, "Claude Code stream timed out");
  const [diagnostic] = terminal.error.diagnostics.filter(({ type }) => type === "claude-cage.guest-stream");
  assert.equal(diagnostic.details.events, 3);
  assert.equal(diagnostic.details.lastEvent, "toolcall_delta");
  assert.equal(diagnostic.details.toolJsonChars, 7);
  assert(Number.isSafeInteger(diagnostic.details.idleMs) && diagnostic.details.idleMs >= 0);
  assert(diagnostic.details.elapsedMs >= diagnostic.details.idleMs);
  io.input.end();
  await io.running;
});

test("request timeout is upstream inactivity time, not the whole-turn deadline", async () => {
  const upstream = fixtureUpstream();
  const io = await start(upstream, { sessionId: "session", inactivityTimeoutMs: 500 });
  const result = await request(io, {
    id: 1, op: "turn", model,
    transcript: { mode: "full", messages: [user("slow-active")] }, options: { timeoutMs: 30 },
  });
  const terminal = assembled(result).at(-1);
  assert.equal(terminal.reason, "stop");
  assert.equal(terminal.message.content[0].text, "reply:slow-active");
  assert.equal(upstream.calls[0].options.timeoutMs, 30);
  io.input.end();
  await io.running;
});

test("guest keeps only a consistent Cage account profile", () => {
  const id = "4067a4d286ebcffbed0b616d";
  const subject = "a".repeat(64);
  const home = "/home/guest";
  const config = `${home}/.local/share/cage/claude-accounts/${id}/config`;
  assert.deepEqual(cageAccount({ CLAUDE_CONFIG_DIR: "/elsewhere" }, home), { id: null, env: {} });
  assert.deepEqual(cageAccount({ CAGE_CLAUDE_ACCOUNT_ID: id, CAGE_CLAUDE_SUBJECT: subject, CLAUDE_CONFIG_DIR: config,
    CAGE_LOGIN_OWNER: id, ANTHROPIC_API_KEY: "leak" }, home), {
    id, env: { CAGE_CLAUDE_ACCOUNT_ID: id, CAGE_CLAUDE_SUBJECT: subject, CLAUDE_CONFIG_DIR: config, CAGE_LOGIN_OWNER: id },
  });
  assert.deepEqual(cageAccount({ CAGE_CLAUDE_ACCOUNT_ID: "default", CAGE_CLAUDE_SUBJECT: subject }, home),
    { id: "default", env: { CAGE_CLAUDE_ACCOUNT_ID: "default", CAGE_CLAUDE_SUBJECT: subject } });
  for (const env of [
    { CAGE_CLAUDE_ACCOUNT_ID: "../x", CAGE_CLAUDE_SUBJECT: subject },
    { CAGE_CLAUDE_ACCOUNT_ID: id, CLAUDE_CONFIG_DIR: config },
    { CAGE_CLAUDE_ACCOUNT_ID: id, CAGE_CLAUDE_SUBJECT: subject, CLAUDE_CONFIG_DIR: `${home}/.claude` },
    { CAGE_CLAUDE_ACCOUNT_ID: "default", CAGE_CLAUDE_SUBJECT: subject, CLAUDE_CONFIG_DIR: config },
  ]) assert.throws(() => cageAccount(env, home));
});

test("guest runs the real claude so the upstream relay keeps ANTHROPIC_BASE_URL", () => {
  const id = "0123456789abcdef01234567";
  const subject = "a".repeat(64);
  const home = "/home/guest";
  const { id: accountId, env } = cliEnvironment({
    CAGE_CLAUDE_ACCOUNT_ID: id, CAGE_CLAUDE_SUBJECT: subject,
    CLAUDE_CONFIG_DIR: `${home}/.local/share/cage/claude-accounts/${id}/config`,
    PATH: "/usr/local/lib/cage-claude-bin:/usr/bin", ANTHROPIC_API_KEY: "leak",
  }, home);
  assert.equal(accountId, id);
  assert.ok(!env.PATH.split(":").includes("/usr/local/lib/cage-claude-bin"));
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.throws(() => cliEnvironment({ ANTHROPIC_BASE_URL: "http://elsewhere" }, home), /ANTHROPIC_BASE_URL/);
});

test("aborted write after upstream error still clears committed transcript hash", async () => {
  const upstream = fixtureUpstream();
  let closeStarted;
  let releaseClose;
  const waitingForClose = new Promise((resolve) => { closeStarted = resolve; });
  const holdClose = new Promise((resolve) => { releaseClose = resolve; });
  const originalClose = upstream.closeClaudeProcesses.bind(upstream);
  let holdNextClose = false;
  upstream.closeClaudeProcesses = async (sessionId) => {
    await originalClose(sessionId);
    if (holdNextClose) {
      holdNextClose = false;
      closeStarted();
      await holdClose;
    }
  };
  const io = await start(upstream, { sessionId: "session" });
  const firstMessages = [user("first")];
  const first = await request(io, {
    id: 1, op: "turn", model, transcript: { mode: "full", messages: firstMessages }, options: {},
  });
  const accepted = first.find(({ type }) => type === "accepted");
  assert.equal(io.service.transcriptHash, accepted.transcriptHash);

  holdNextClose = true;
  await writeFrame(io.input, {
    id: 2, op: "turn", model,
    transcript: { mode: "append", baseHash: accepted.transcriptHash, messages: [doneMessage(model, [{ type: "text", text: "reply:first" }]), user("tool stall")] },
    options: {},
  });
  await waitingForClose;
  const turn2Signal = upstream.calls[1].options.signal;
  const aborted = new Promise((resolve) => turn2Signal.addEventListener("abort", resolve, { once: true }));
  await writeFrame(io.input, { type: "cancel", id: 2 });
  await aborted;
  releaseClose();
  for (;;) {
    const { value } = await io.frames.next();
    if (value.id === 2 && value.type === "error") break;
  }
  assert.equal(io.service.transcriptHash, undefined);

  const staleAppend = await request(io, {
    id: 3, op: "turn", model,
    transcript: { mode: "append", baseHash: accepted.transcriptHash, messages: [user("after error")] },
    options: {},
  });
  assert.equal(staleAppend.at(-1).fatal, true);
  assert.match(staleAppend.at(-1).message, /hashes differ/);
  await assert.rejects(io.running);
});
