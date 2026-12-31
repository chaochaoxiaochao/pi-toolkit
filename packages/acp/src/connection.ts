import { spawn } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { client, methods, ndJsonStream, type McpServer, type PromptResponse, type RequestPermissionRequest, type SessionConfigOption, type SessionUpdate } from '@agentclientprotocol/sdk/unstable';
import { buildPrompt, type ForkPoint } from './context.ts';
import { askQuestions, type AgyQuestion } from './questions.ts';
import type { Message } from '@earendil-works/pi-ai';

export type Launch = { command: string; args: string[] };
function supportsStepFork(agent?: { name: string; version: string } | null) {
  // Earlier versions accept the metadata but silently fork the *entire* conversation.
  if (agent?.name !== 'Antigravity ACP Server') return false;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(agent.version);
  if (!match) return false;
  const [, major, minor, patch] = match.map(Number);
  return major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 28)));
}
export type Turn = {
  history: Message[]; start: number; model: string; signal?: AbortSignal;
  family?: string; effort?: string;
  toolTimeoutMs?: number | null;
  update: (event: SessionUpdate) => Promise<void>;
  onRunningChange?: (running: string[]) => void;
  permission: (request: RequestPermissionRequest, signal: AbortSignal) => Promise<string | undefined>;
  question?: (questions: AgyQuestion[], signal: AbortSignal) => Promise<string | undefined>;
  shouldSteer?: () => boolean;
  /** A supervisor decides about permissions: wait for it however long it takes. */
  patient?: boolean;
  /** More to say to AGY after it ended its turn, in the same Pi turn. */
  next?: () => string | undefined;
  payload?: (blocks: unknown) => Promise<unknown>;
};

export function connect(launch: Launch, cwd: string) {
  const child = spawn(launch.command, launch.args, { cwd, stdio: 'pipe', detached: process.platform !== 'win32' });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-8192);
  });
  function diagnostic(error: unknown) {
    const cause = stopped.signal.reason ?? error;
    if (!(cause instanceof Error) || cause.name === 'AbortError') return cause;
    // Only include short diagnostic lines, not CLI debug payloads or credentials.
    const lines = stripVTControlCharacters(stderr).split(/[\r\n]+/)
      .filter(line => line.length <= 256 && /\b(error|failed|invalid|unknown|denied|expired|fatal|login|required)\b/i.test(line))
      .filter(line => !/[\x00-\x1f{}=]|:\/\/|authorization|bearer|cookie|token|password|secret|api[-_ ]?key|[a-z\d_-]{24,}/i.test(line))
      .slice(-4);
    return lines.length ? new Error(`${cause.message}\nACP stderr: ${lines.join('\n')}`, { cause }) : cause;
  }
  let active: Turn | undefined;
  let id: string | undefined;
  let forked = false;
  let info: { configOptions?: SessionConfigOption[] | null } | undefined;
  let embedded = false;
  let timer: NodeJS.Timeout;
  const stopped = new AbortController();
  let callbacks = Promise.resolve();
  let followup: string | undefined;
  let suppressQuestionText = false;
  let awaitingQuestion = false;
  const handledQuestions = new Set<string>();
  const running = new Map<string, string>();
  // AGY ends the earlier RPC when the next prompt arrives, not when the earlier tool finishes.
  // Keep the native stream alive while Pi drains its queue and constructs the next provider request.
  let handoff: PromiseWithResolvers<Turn | undefined> | undefined;
  let yieldTurn: (() => void) | undefined;
  let cancelForSwitch: (() => void) | undefined;
  let switching = false;
  function deadline(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(() => close(new Error('ACP timed out without progress')), ms);
    timer.unref();
  }
  function arm(turn?: Turn) {
    if (awaitingQuestion) { clearTimeout(timer); return; }
    if (running.size > 0) {
      const ms = turn?.toolTimeoutMs === undefined ? 3600000 : turn.toolTimeoutMs;
      if (ms === null) clearTimeout(timer);
      else deadline(ms);
    } else {
      deadline(600000);
    }
  }
  function notifyRunning(turn?: Turn) {
    turn?.onRunningChange?.(awaitingQuestion ? [] : [...running.values()]);
  }
  function close(reason = new Error('ACP connection closed')) {
    if (stopped.signal.aborted) return;
    stopped.abort(reason);
    handoff?.resolve(undefined);
    clearTimeout(timer);
    connection.close();
    const kill = (signal: NodeJS.Signals) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal); } catch { /* already exited */ }
    };
    kill('SIGTERM');
    setTimeout(() => kill('SIGKILL'), 1500).unref();
  }
  child.on('error', close);
  child.stdin.on('error', close);
  child.on('exit', (code, signal) => close(new Error(`ACP exited: ${signal ?? code}`)));
  const connection = client({ name: 'pi-acp' })
    .onNotification(methods.client.session.update, async ({ params }) => {
      const turn = handoff ? await handoff.promise : active;
      if (!turn || turn.signal?.aborted || params.sessionId !== id) return;
      let toolsFinished = false;
      let runningChanged = false;
      if (params.update.sessionUpdate === 'tool_call' || params.update.sessionUpdate === 'tool_call_update') {
        const { toolCallId, status } = params.update;
        if (status === 'completed' || status === 'failed' || status === 'cancelled') {
          runningChanged = running.delete(toolCallId);
          toolsFinished = !running.size;
        } else if (status || params.update.sessionUpdate === 'tool_call') {
          const input = params.update.rawInput as Record<string, unknown> | undefined;
          const command = input?.CommandLine ?? input?.command ?? input?.Command;
          const raw = params.update.title || (typeof command === 'string' ? command : '') || running.get(toolCallId) || 'Tool';
          const label = raw.replace(/\s+/g, ' ').trim() || 'Tool';
          runningChanged = running.get(toolCallId) !== label;
          running.set(toolCallId, label);
        }
      }
      const questions = askQuestions(params.update);
      const question = turn.question;
      const toolId = params.update.sessionUpdate === 'tool_call' || params.update.sessionUpdate === 'tool_call_update'
        ? params.update.toolCallId : undefined;
      if (questions && question && toolId && !handledQuestions.has(toolId)) {
        const pending = params.update as Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>;
        handledQuestions.add(toolId);
        suppressQuestionText = true;
        awaitingQuestion = true;
        clearTimeout(timer);
        notifyRunning(turn);
        callbacks = callbacks.then(async () => {
          try {
            await turn.update(pending);
            const signal = AbortSignal.any([stopped.signal, ...(turn.signal ? [turn.signal] : [])]);
            followup = await question(questions, signal);
            if (followup) await turn.update({ ...pending, rawOutput: followup });
          } finally {
            awaitingQuestion = false;
            notifyRunning(turn);
            if (!stopped.signal.aborted && active && !turn.signal?.aborted) arm(turn);
          }
        }).catch(close);
      } else {
        if (runningChanged) notifyRunning(turn);
        arm(turn);
        callbacks = callbacks.then(() => {
          // Wait for the dialog before deciding whether to hide the textual question.
          if (followup && params.update.sessionUpdate === 'agent_message_chunk') return;
          return turn.update(params.update);
        }).catch(close);
      }
      if (toolsFinished) {
        if (switching) cancelForSwitch?.();
        else if (!suppressQuestionText && turn.shouldSteer?.()) yieldTurn?.();
      }
      return callbacks;
    })
    .onRequest(methods.client.session.requestPermission, async ({ params }) => {
      const turn = handoff ? await handoff.promise : active;
      if (turn && params.sessionId === id) {
        const signal = AbortSignal.any([stopped.signal, ...(turn.patient ? [] : [AbortSignal.timeout(120000)]), ...(turn.signal ? [turn.signal] : [])]);
        if (turn.patient) clearTimeout(timer);
        const optionId = await turn.permission(params, signal);
        if (turn.patient && active && !stopped.signal.aborted) arm(turn);
        if (!signal.aborted && optionId && params.options.some(o => o.optionId === optionId)) {
          return { outcome: { outcome: 'selected' as const, optionId } };
        }
      }
      return { outcome: { outcome: 'cancelled' as const } };
    }).connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>));
  const agent = connection.agent;
  const session = methods.agent.session;
  async function configure(sessionId: string, turn: Turn) {
    function select(key: string) {
      return info?.configOptions?.find(o => o.id === key && o.type === 'select');
    }
    async function set(configId: string, value: string) {
      const option = select(configId);
      if (option?.type !== 'select' || !option.options.some(item => 'value' in item
        ? item.value === value : item.options.some(o => o.value === value))) {
        throw new Error(`AGY does not offer ${configId}=${value} for this session`);
      }
      if (option.currentValue === value) return;
      const result = await agent.request(session.setConfigOption, { sessionId, configId, value });
      info = result;
      if (select(configId)?.currentValue !== value) throw new Error(`AGY did not apply ${configId}=${value}`);
    }
    if (!turn.family || !select('model')) {
      await agent.request('session/set_model', { sessionId, modelId: turn.model });
      return;
    }
    await set('model', turn.family);
    // Available effort levels depend on the newly selected model.
    if (turn.effort) await set('thought_level', turn.effort);
  }
  return {
    close,
    get sessionInfo() { return info; },
    get forked() { return forked; },
    get closed() { return stopped.signal.aborted; },
    get awaitingSteer() { return !!handoff; },
    stopForSwitch() {
      switching = true;
      if (!running.size) cancelForSwitch?.();
    },
    async open(resume?: string, mcpServers: McpServer[] = [], signal?: AbortSignal, fork?: ForkPoint) {
      const abort = () => close(signal?.reason);
      signal?.throwIfAborted();
      signal?.addEventListener('abort', abort, { once: true });
      try {
        deadline(30000);
        const hello = await agent.request(methods.agent.initialize, { protocolVersion: 1, clientCapabilities: {} });
        embedded = !!hello.agentCapabilities?.promptCapabilities?.embeddedContext;
        const params = { cwd, mcpServers };
        const caps = hello.agentCapabilities?.sessionCapabilities;
        if (resume && (caps?.resume || hello.agentCapabilities?.loadSession)) {
          try {
            info = await agent.request(caps?.resume ? session.resume : session.load, { ...params, sessionId: resume });
            id = resume;
          } catch (error) {
            if ((error as { code?: number }).code !== -32002 && !/session (?:not found|does not exist)|unknown session/i.test(String(error))) throw error;
          }
        } else if (fork && caps?.fork && supportsStepFork(hello.agentInfo)) {
          try {
            const branch = await agent.request(session.fork, {
              ...params, sessionId: fork.sessionId,
              _meta: { jetbrains: { air: { fork: { messageId: fork.messageId } } } },
            });
            if (!branch.sessionId || branch.sessionId === fork.sessionId) throw new Error('AGY did not create an independent fork');
            info = branch;
            id = branch.sessionId;
            forked = true;
          } catch (error) {
            const { code } = error as { code?: number };
            if (code !== -32002 && code !== -32602 && !/session (?:not found|does not exist)|unknown session/i.test(String(error))) throw error;
          }
        }
        if (!id) {
          const created = await agent.request(session.new, params);
          info = created;
          id = created.sessionId;
        }
        return id;
      } catch (error) {
        throw diagnostic(error);
      } finally { signal?.removeEventListener('abort', abort); }
    },
    async prompt(turn: Turn) {
      if (!id || active) throw new Error('ACP session is not ready');
      handledQuestions.clear();
      suppressQuestionText = false;
      awaitingQuestion = false;
      switching = false;
      const sessionId = id;
      stderr = '';
      const cancel = () => {
        void agent.notify(session.cancel, { sessionId }).catch(close);
        deadline(1500);
      };
      cancelForSwitch = cancel;
      turn.signal?.throwIfAborted();
      turn.signal?.addEventListener('abort', cancel, { once: true });
      try {
        deadline(30000);
        if (!handoff) await configure(sessionId, turn);
        const blocks = buildPrompt(turn.history, turn.start, embedded);
        let prompt = await turn.payload?.(blocks) ?? blocks;
        turn.signal?.throwIfAborted();
        active = turn;
        handoff?.resolve(turn);
        handoff = undefined;
        deadline(600000);
        let result;
        for (let questions = 0; ; questions++) {
          followup = undefined;
          running.clear();
          const reply = agent.request(session.prompt, { sessionId, prompt: prompt as typeof blocks });
          const boundary = Promise.withResolvers<PromptResponse>();
          yieldTurn = () => {
            handoff = Promise.withResolvers<Turn | undefined>();
            boundary.resolve({ stopReason: 'end_turn' });
          };
          result = await Promise.race([reply, boundary.promise]);
          yieldTurn = undefined;
          await callbacks;
          if (handoff) {
            // The response to the first RPC is only an acknowledgement of the handoff.
            void reply.then(r => {
              if (r.stopReason !== 'end_turn') close(new Error(`ACP steering failed: ${r.stopReason}`));
            }).catch(close);
            break;
          }
          const more = followup ?? (result.stopReason === 'end_turn' ? turn.next?.() : undefined);
          if (!more || switching) break;
          if (questions >= 19) throw new Error('ACP asked too many consecutive questions');
          suppressQuestionText = false;
          prompt = [{ type: 'text', text: more }];
          deadline(600000);
        }
        stopped.signal.throwIfAborted();
        turn.signal?.throwIfAborted();
        return result;
      } catch (error) {
        throw diagnostic(error);
      } finally {
        active = undefined;
        awaitingQuestion = false;
        running.clear();
        turn.onRunningChange?.([]);
        yieldTurn = undefined;
        cancelForSwitch = undefined;
        turn.signal?.removeEventListener('abort', cancel);
        if (handoff) deadline(30000);
        else clearTimeout(timer);
      }
    },
  };
}
