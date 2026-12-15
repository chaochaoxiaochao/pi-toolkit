import { spawn } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { client, methods, ndJsonStream, type McpServer, type RequestPermissionRequest, type SessionUpdate } from '@agentclientprotocol/sdk/unstable';
import { buildPrompt } from './context.ts';
import { askQuestions, type AgyQuestion } from './questions.ts';
import type { Message } from '@earendil-works/pi-ai';

export type Launch = { command: string; args: string[] };
export type Turn = {
  history: Message[]; start: number; model: string; signal?: AbortSignal;
  update: (event: SessionUpdate) => Promise<void>;
  permission: (request: RequestPermissionRequest, signal: AbortSignal) => Promise<string | undefined>;
  question?: (questions: AgyQuestion[], signal: AbortSignal) => Promise<string | undefined>;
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
  let embedded = false;
  let timer: NodeJS.Timeout;
  const stopped = new AbortController();
  let callbacks = Promise.resolve();
  let followup: string | undefined;
  let suppressQuestionText = false;
  const handledQuestions = new Set<string>();
  // ACP cannot inject a message into a running prompt. A steer cancels the prompt once no native tool runs,
  // matching Pi, which delivers steering after the current tool calls finish.
  const running = new Set<string>();
  let steer: (() => boolean) | undefined;
  let steered = false;
  let interrupt = () => {};
  function steerIfIdle() {
    if (!steer || running.size || !active) return;
    // Pi may queue the message after this check; keep the request and re-check on later updates.
    if (!steer()) return;
    steer = undefined;
    steered = true;
    interrupt();
  }
  function deadline(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(() => close(new Error('ACP timed out without progress')), ms);
    timer.unref();
  }
  function close(reason = new Error('ACP connection closed')) {
    if (stopped.signal.aborted) return;
    stopped.abort(reason);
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
    .onNotification(methods.client.session.update, ({ params }) => {
      const turn = active;
      if (!turn || turn.signal?.aborted || params.sessionId !== id) return;
      deadline(params.update.sessionUpdate.startsWith('tool_call') ? 3600000 : 600000);
      if (params.update.sessionUpdate === 'tool_call' || params.update.sessionUpdate === 'tool_call_update') {
        const { toolCallId, status } = params.update;
        if (status === 'completed' || status === 'failed') running.delete(toolCallId);
        else if (status || params.update.sessionUpdate === 'tool_call') running.add(toolCallId);
      }
      const questions = askQuestions(params.update);
      const question = turn.question;
      const toolId = params.update.sessionUpdate === 'tool_call' || params.update.sessionUpdate === 'tool_call_update'
        ? params.update.toolCallId : undefined;
      if (questions && question && toolId && !handledQuestions.has(toolId)) {
        const pending = params.update as Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>;
        handledQuestions.add(toolId);
        suppressQuestionText = true;
        callbacks = callbacks.then(async () => {
          await turn.update(pending);
          const signal = AbortSignal.any([stopped.signal, ...(turn.signal ? [turn.signal] : [])]);
          followup = await question(questions, signal);
          if (followup) await turn.update({ ...pending, rawOutput: followup });
        }).catch(close);
      } else if (!(suppressQuestionText && params.update.sessionUpdate === 'agent_message_chunk')) {
        callbacks = callbacks.then(() => turn.update(params.update)).catch(close);
      }
      steerIfIdle();
      return callbacks;
    })
    .onRequest(methods.client.session.requestPermission, async ({ params }) => {
      const turn = active;
      if (turn && params.sessionId === id) {
        const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(120000), ...(turn.signal ? [turn.signal] : [])]);
        const optionId = await turn.permission(params, signal);
        if (!signal.aborted && optionId && params.options.some(o => o.optionId === optionId)) {
          return { outcome: { outcome: 'selected' as const, optionId } };
        }
      }
      return { outcome: { outcome: 'cancelled' as const } };
    }).connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>));
  const agent = connection.agent;
  const session = methods.agent.session;
  return {
    close,
    get closed() { return stopped.signal.aborted; },
    /** Cancel the running prompt after native tools finish, if `pending()` still holds then. */
    steer(pending: () => boolean) {
      if (stopped.signal.aborted || steered) return;
      steer = pending;
      steerIfIdle();
    },
    async open(resume?: string, mcpServers: McpServer[] = [], signal?: AbortSignal) {
      const abort = () => close(signal?.reason);
      signal?.throwIfAborted();
      signal?.addEventListener('abort', abort, { once: true });
      try {
        deadline(30000);
        const hello = await agent.request(methods.agent.initialize, { protocolVersion: 1, clientCapabilities: {} });
        embedded = !!hello.agentCapabilities?.promptCapabilities?.embeddedContext;
        const params = { cwd, mcpServers };
        if (resume && hello.agentCapabilities?.loadSession) {
          try {
            await agent.request(session.load, { ...params, sessionId: resume });
            id = resume;
          } catch (error) {
            if (!/session (?:not found|does not exist)|unknown session/i.test(String(error))) throw error;
          }
        }
        if (!id) {
          const created = await agent.request(session.new, params) as { sessionId: string };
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
      steered = false;
      const sessionId = id;
      stderr = '';
      const cancel = () => {
        void agent.notify(session.cancel, { sessionId }).catch(close);
        deadline(1500);
      };
      interrupt = cancel;
      turn.signal?.throwIfAborted();
      turn.signal?.addEventListener('abort', cancel, { once: true });
      try {
        deadline(30000);
        await agent.request('session/set_model', { sessionId, modelId: turn.model });
        const blocks = buildPrompt(turn.history, turn.start, embedded);
        let prompt = await turn.payload?.(blocks) ?? blocks;
        turn.signal?.throwIfAborted();
        active = turn;
        deadline(600000);
        let result;
        for (let questions = 0; ; questions++) {
          followup = undefined;
          running.clear();
          const reply = agent.request(session.prompt, { sessionId, prompt: prompt as typeof blocks });
          steerIfIdle();
          result = await reply;
          await callbacks;
          if (!followup || steered) break;
          if (questions >= 19) throw new Error('ACP asked too many consecutive questions');
          suppressQuestionText = false;
          prompt = [{ type: 'text', text: followup }];
          deadline(600000);
        }
        stopped.signal.throwIfAborted();
        turn.signal?.throwIfAborted();
        return { ...result, steered };
      } catch (error) {
        throw diagnostic(error);
      } finally {
        active = undefined;
        steer = undefined;
        interrupt = () => {};
        turn.signal?.removeEventListener('abort', cancel);
        clearTimeout(timer);
      }
    },
  };
}
