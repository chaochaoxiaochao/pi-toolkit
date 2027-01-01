import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { convertToLlm, getAgentDir, SettingsManager, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Api, Message, Model, StreamOptions, TranscriptContext } from '@earendil-works/pi-ai';
import { askingFirst, settings, discover, sessionModels, storedModels } from '../src/catalog.ts';
import { checkpoint, forkKey, forkPrefix, unseen, type Checkpoint, type ForkPoint } from '../src/context.ts';
import { connect, type Launch } from '../src/connection.ts';
import { installRenderer } from '../src/render.ts';
import { output } from '../src/stream.ts';
import { herdrChild, hostBridge, worktreeBridge } from '../src/bridges.ts';
import { answerQuestions } from '../src/questions.ts';
import { questionDialog } from '../src/question-ui.ts';

function accountGeneration() {
  const file = join(homedir(), '.gemini', 'pi-agy-generation');
  let value: string;
  try {
    value = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error('AGY switch incomplete. Check agy-pool status and retry use.');
  return value;
}

async function runtime(pi: ExtensionAPI, provider: string, launch: Launch) {
  let catalog: Model<'pi-acp'>[] = [];
  let listing: Promise<Model<'pi-acp'>[]> | undefined;
  let ctx: ExtensionContext | undefined;
  let live: ReturnType<typeof connect> | undefined;
  let current: string | undefined;
  let memory: Checkpoint | undefined;
  const points = new Map<string, ForkPoint>();
  let child: Awaited<ReturnType<typeof herdrChild>> | undefined;
  let worktree: Awaited<ReturnType<typeof worktreeBridge>>;
  let supervisor: Awaited<ReturnType<typeof hostBridge>>;
  // Set when AGY schedules a worktree switch: end the AGY turn so Pi can switch after agent_settled.
  let switching = false;
  let busy = false;
  let steering = false;
  const reset = () => {
    live?.close(); live = undefined; current = undefined;
    child?.close(); child = undefined; worktree?.close(); worktree = undefined; supervisor?.close(); supervisor = undefined;
  };
  pi.on('session_start', (_, context) => { ctx = context; });
  pi.on('session_shutdown', () => { reset(); ctx = undefined; memory = undefined; points.clear(); });
  pi.on('input', (event, context) => {
    if (event.streamingBehavior === 'steer' && busy && !child && context.model?.provider === provider) steering = true;
  });
  pi.on('agent_end', () => {
    if (live?.awaitingSteer) { reset(); memory = undefined; }
  });
  function state(host: ExtensionContext, delegated = false) {
    const key = createHash('sha256').update(JSON.stringify([host.cwd, host.sessionManager.getSessionId(), provider, launch])).digest('hex');
    const dir = join(getAgentDir(), 'acp-sessions');
    const file = join(dir, key + '.json');
    const persist = !delegated && !!host.sessionManager.getSessionFile();
    const persisted = persist && existsSync(file);
    const saved: Checkpoint | undefined = persisted ? JSON.parse(readFileSync(file, 'utf8')) : memory;
    function store(path: string, value: Checkpoint | ForkPoint) {
      mkdirSync(dir, { mode: 0o700, recursive: true });
      const temp = path + '.' + crypto.randomUUID();
      writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
      renameSync(temp, path);
    }
    function save(value: Checkpoint) {
      const next: Checkpoint = supervisor?.agent ? { ...value, readOnly: true } : value;
      if (persist) store(file, next);
      else if (!child) memory = next;
    }
    function forkPoint(history: Message[], point?: ForkPoint): ForkPoint | undefined {
      if (delegated) return;
      const key = forkKey(JSON.stringify([host.cwd, provider, launch]), history);
      if (!key) return;
      const path = join(dir, `turn-${key}.json`);
      if (point) {
        if (persist) store(path, point);
        else points.set(key, point);
      } else if (!persist) return points.get(key);
      else if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
    }
    function invalidate() {
      if (persisted) unlinkSync(file);
      memory = undefined;
    }
    return { saved, save, invalidate, forkPoint };
  }
  async function open(host: ExtensionContext, delegated: boolean, saved?: Checkpoint, signal?: AbortSignal, fork?: ForkPoint) {
    let resume = saved?.sessionId;
    if (resume && current === resume && live && !live.closed) return live;
    reset();
    if (delegated) {
      const dir = process.env.PI_HERDR_SUBAGENTS_TASK_DIR;
      if (!dir) throw new Error('Missing Herdr task directory');
      child = await herdrChild(pi, dir);
    } else if (!(supervisor = await hostBridge(pi, host.cwd))) worktree = await worktreeBridge(pi, host, () => { switching = true; live?.stopForSwitch(); });
    const agent = child?.name ?? supervisor?.agent;
    // A session that could write would still write. A fork gets the tools of the new agent.
    if (!child && !!saved?.readOnly !== !!supervisor?.agent) resume = undefined;
    if (agent && launch.args.some(arg => arg.startsWith('--agent'))) throw new Error('This session selects its own ACP agent');
    const args = supervisor ? askingFirst(launch.args) : launch.args;
    live = connect({ ...launch, args: agent ? [...args, '--agent', agent] : args }, host.cwd);
    const servers = [child, supervisor, worktree].flatMap(bridge => bridge ? [bridge.mcp] : []);
    current = await live.open(resume, servers, signal, fork);
    const offered = sessionModels(provider, live.sessionInfo);
    if (offered && JSON.stringify(offered.map(m => m.id)) !== JSON.stringify(catalog.map(m => m.id))) register(catalog = offered);
    return live;
  }
  function wireModel(model: Model<Api>, level: string) {
    const variants = Object.entries(model.thinkingLevelMap ?? {}).filter(([, wire]) => wire);
    const [effort, wire] = variants.find(([name]) => name === level) ?? variants[0] ?? [];
    return { family: model.id, model: wire ?? model.id, effort };
  }
  function recordWindow(host: ExtensionContext, model: Model<Api>, size: number) {
    if (!Number.isSafeInteger(size) || size <= 0) return;
    for (const entry of [model, host.model, ...catalog]) {
      if (entry?.provider === provider && entry.id === model.id) entry.contextWindow = size;
    }
  }
  function projection(host: ExtensionContext) {
    return convertToLlm(host.sessionManager.buildSessionProjection().messages).filter(m => m.role !== 'system');
  }
  pi.on('session_before_compact', async (event, host) => {
    const model = host.model;
    if (model?.provider !== provider) return;
    if (event.reason !== 'manual' || busy || process.env.PI_HERDR_SUBAGENTS_CHILD === '1') return { cancel: true };
    busy = true;
    try {
      const generation = provider === 'agy' ? accountGeneration() : undefined;
      const { saved } = state(host);
      const history = projection(host);
      if (!saved || saved.generation !== generation || !history.length || unseen(history, saved) !== history.length) {
        throw new Error('Send a message to AGY before compacting this branch.');
      }
      const connection = await open(host, false, saved, event.signal);
      if (current !== saved.sessionId) throw new Error('The saved AGY conversation is unavailable.');
      // AGY treats trailing text as a new task, not as summary instructions.
      if (event.customInstructions) host.ui.notify('AGY /compact ignores Pi summary instructions.', 'warning');
      let used: number | undefined;
      let replied = false;
      const result = await connection.prompt({
        history: [{ role: 'user', content: '/compact', timestamp: Date.now() }], start: 0,
        ...wireModel(model, pi.getThinkingLevel()), signal: event.signal,
        async permission() { return undefined; },
        async update(update) {
          if (update.sessionUpdate === 'usage_update') {
            used = update.used;
            recordWindow(host, model, update.size);
          }
          if (update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'tool_call') replied = true;
        },
      });
      if (result.stopReason !== 'end_turn' || replied || used === undefined) throw new Error('AGY did not confirm compaction.');
      // AGY keeps the summary private. Retain Pi's local history for other models and recovery.
      const first = host.sessionManager.buildContextEntries()[0];
      const previous = first.type === 'compaction' ? first : undefined;
      return { compaction: {
        summary: previous?.summary ?? 'AGY compacted its context. Pi retained the local conversation.',
        firstKeptEntryId: previous?.firstKeptEntryId ?? first.id, tokensBefore: event.preparation.tokensBefore,
        details: { acpProvider: provider, used },
      } };
    } catch (error) {
      reset();
      if (!event.signal.aborted) host.ui.notify(String(error), 'error');
      return { cancel: true };
    } finally { busy = false; }
  });
  pi.on('session_compact', (_, host) => {
    // Pi can report an older entry when two compactions have identical summary text.
    const entry = host.sessionManager.getLeafEntry();
    if (entry?.type !== 'compaction' || (entry.details as { acpProvider?: string } | undefined)?.acpProvider !== provider) return;
    // Pi prepends a timestamped summary. Bind the checkpoint to that new prefix, not the pre-compact one.
    const { saved, save } = state(host);
    if (saved && current === saved.sessionId) save(checkpoint(projection(host).slice(0, -1), current, saved.reply, saved.generation));
  });
  function stream(model: Model<Api>, context: TranscriptContext, options: StreamOptions & { reasoning?: unknown } = {}) {
    const writer = output(model, options);
    async function run() {
      if (busy || !ctx) throw new Error('ACP requires an idle Pi session');
      if (options.sessionId !== ctx.sessionManager.getSessionId()) {
        throw new Error('ACP only supports main conversation turns, not side sessions or automatic summaries');
      }
      busy = true;
      const host = ctx;
      const delegated = process.env.PI_HERDR_SUBAGENTS_CHILD === '1';
      const interactive = host.hasUI && host.mode === 'tui' && !delegated;
      const statusKey = `acp:${provider}`;
      const setActivity = (labels: string[]) => {
        if (!interactive) return;
        if (!labels.length) {
          host.ui.setWorkingMessage();
          host.ui.setStatus(statusKey, undefined);
          return;
        }
        const first = labels[0].length > 48 ? labels[0].slice(0, 47) + '…' : labels[0];
        const prefix = labels.length === 1 ? 'ACP running' : `ACP running (${labels.length})`;
        host.ui.setWorkingMessage(`${prefix}: ${first}`);
        host.ui.setStatus(statusKey, `ACP: ${labels.length} running`);
      };
      try {
        const history = context.messages.filter(m => m.role !== 'system');
        const { saved, save, invalidate, forkPoint } = state(host, delegated);
        const generation = provider === 'agy' ? accountGeneration() : undefined;
        let start = saved?.generation === generation ? unseen(history, saved) : 0;
        options.signal?.throwIfAborted();
        const { prefix, cancelled } = !start ? forkPrefix(history) : { prefix: [], cancelled: false };
        const candidate = !start ? forkPoint(prefix) : undefined;
        const point = candidate?.generation === generation ? candidate : undefined;
        const connection = await open(host, delegated, start && !delegated ? saved : undefined, options.signal, point);
        if (point && connection.forked) start = history.length - 1;
        else if (current !== saved?.sessionId) start = 0;
        if (cancelled && !delegated && prefix.length > 0 && !connection.forked) {
          host.ui.notify('Started a new AGY session with recent visible history only.', 'warning');
        }
        const wire = wireModel(model, typeof options.reasoning === 'string' ? options.reasoning : 'medium');
        // Do not resume a conversation whose last native turn has uncertain side effects.
        invalidate();
        await options.onResponse?.({ status: 200, headers: {} }, model);
        writer.start();
        let messageId: string | undefined;
        const result = await connection.prompt({ history, start, ...wire, signal: options.signal,
          toolTimeoutMs: interactive || supervisor ? null : undefined,
          patient: !!supervisor,
          next: () => supervisor?.next(),
          onRunningChange(labels) { setActivity(labels); if (!labels.length) supervisor?.idle(); },
          async update(event) {
            supervisor?.update(event);
            if ((event.sessionUpdate === 'agent_message_chunk' || event.sessionUpdate === 'agent_thought_chunk') && event.messageId) {
              messageId = event.messageId;
            }
            if (event.sessionUpdate === 'usage_update') recordWindow(host, model, event.size);
            await writer.update(event);
          },
          shouldSteer: () => steering && !child && host.hasPendingMessages(),
          payload: async blocks => options.onPayload?.(blocks, model),
          async question(questions, signal) {
            // Whoever supervises may be nowhere near this terminal.
            if (supervisor) return '这里没有人能回答 ask_question。拿不准的用 task_ask 问，其余自己定，接着做。';
            if (!host.hasUI || child) return;
            return host.mode === 'tui' ? questionDialog(host.ui, questions, signal) : answerQuestions(host.ui, questions, signal);
          },
          async permission(request, signal) {
            if (supervisor) return supervisor.permission(request, signal);
            const approved = child?.permission(request) ?? worktree?.permission(request);
            if (approved || child?.readOnly) return approved;
            if (!host.hasUI) return;
            const labels = request.options.map((o, i) => `${i + 1}. ${o.name}`);
            const call = request.toolCall;
            const subject = [call.title ?? 'ACP permission', ...call.locations?.map(item => item.path) ?? [],
              call.rawInput == null ? '' : JSON.stringify(call.rawInput)].filter(Boolean).join('\n');
            const choice = await host.ui.select(subject, labels, { signal });
            if (choice) return request.options[labels.indexOf(choice)]?.optionId;
          },
        });
        if (result.stopReason === 'cancelled' && !switching) throw new DOMException('Cancelled', 'AbortError');
        if (result.stopReason === 'refusal') throw new Error('Antigravity refused this request');
        const next = checkpoint(history, current!, writer.message.responseId!, generation);
        // An in-flight native request is safe to continue here, but not to restore after a crash.
        if (connection.awaitingSteer) memory = next;
        else {
          if (messageId && /^step-\d+$/.test(messageId) && result.stopReason === 'end_turn' && !switching) {
            forkPoint([...history, writer.message], generation ? { sessionId: next.sessionId, messageId, generation } : { sessionId: next.sessionId, messageId });
          }
          save(next);
        }
        writer.finish(result);
      } catch (error) {
        reset();
        throw error;
      } finally {
        setActivity([]);
        // A switch moves Pi to a new session and cwd; the next AGY process starts there.
        if (child || switching) reset();
        busy = false; steering = false; switching = false;
      }
    }
    void run().catch(writer.fail);
    return writer.stream;
  }
  // Pi picks the startup model right after the extensions load, and takes another provider's when this one has no models
  // or no known login by then. So both are given with the registration instead of in a refresh that Pi may not wait for.
  // AGY signs in by itself; the key only tells Pi that nothing is missing.
  const register = (models: Model<'pi-acp'>[]) => pi.registerProvider(provider, {
    name: 'Antigravity (ACP)', baseUrl: 'stdio://acp', api: 'pi-acp', apiKey: 'signed-in-by-agy', models, streamSimple: stream,
    async refreshModels(context) {
      if (context.allowNetwork) {
        const fresh = await (listing ??= discover(provider, launch.command).finally(() => { listing = undefined; }));
        if (context.signal.aborted) return catalog;
        catalog = fresh;
      }
      if (catalog.length && (context.allowNetwork || !context.stored)) await context.publish({ persist: { models: catalog, checkedAt: Date.now() } });
      return catalog;
    },
  });
  // `agy models` takes seconds. Only a start without a stored catalog waits for it.
  catalog = storedModels(provider, join(getAgentDir(), 'models-store.json'));
  if (!catalog.length) catalog = await discover(provider, launch.command).catch(() => []);
  register(catalog);
}

export default async function acp(pi: ExtensionAPI) {
  const agents = settings(join(getAgentDir(), 'acp.json'));
  // Pi checks local text length before session_before_compact. An AGY tool's full
  // output lives outside that text. Keep other providers and persisted settings untouched.
  const proto = SettingsManager.prototype;
  const original = proto.getCompactionSettings;
  const settingsFor: typeof original = function (this: SettingsManager, model) {
    const value = original.call(this, model);
    return model && 'api' in model && model.api === 'pi-acp' && Object.hasOwn(agents, model.provider) ? { ...value, keepRecentTokens: 0 } : value;
  };
  pi.on('session_start', () => { proto.getCompactionSettings = settingsFor; });
  pi.on('session_shutdown', () => { if (proto.getCompactionSettings === settingsFor) proto.getCompactionSettings = original; });
  installRenderer(pi);
  await Promise.all(Object.entries(agents).map(([id, launch]) => runtime(pi, id, launch)));
}
