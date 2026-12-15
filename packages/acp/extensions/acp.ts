import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Api, Model, Provider, StreamOptions, TranscriptContext } from '@earendil-works/pi-ai';
import { settings, discover } from '../src/catalog.ts';
import { checkpoint, unseen, type Checkpoint } from '../src/context.ts';
import { connect, type Launch } from '../src/connection.ts';
import { installRenderer } from '../src/render.ts';
import { output } from '../src/stream.ts';
import { herdrChild, worktreeBridge } from '../src/bridges.ts';
import { answerQuestions } from '../src/questions.ts';

function runtime(pi: ExtensionAPI, provider: string, launch: Launch) {
  let catalog: Model<'pi-acp'>[] = [];
  let listing: Promise<Model<'pi-acp'>[]> | undefined;
  let ctx: ExtensionContext | undefined;
  let live: ReturnType<typeof connect> | undefined;
  let current: string | undefined;
  let memory: Checkpoint | undefined;
  let child: Awaited<ReturnType<typeof herdrChild>> | undefined;
  let worktree: Awaited<ReturnType<typeof worktreeBridge>>;
  // Set when AGY schedules a worktree switch: end the AGY turn so Pi can switch after agent_settled.
  let switching = false;
  let busy = false;
  let steering: (() => boolean) | undefined;
  const reset = () => {
    live?.close(); live = undefined; current = undefined;
    child?.close(); child = undefined; worktree?.close(); worktree = undefined;
  };
  pi.on('session_start', (_, context) => { ctx = context; });
  pi.on('session_shutdown', () => { reset(); ctx = undefined; memory = undefined; });
  pi.on('input', (event, context) => {
    if (event.streamingBehavior !== 'steer' || !busy || child || context.model?.provider !== provider) return;
    // Pi queues the message after input handlers return, so check the queue afterwards.
    steering = () => context.hasPendingMessages();
    setTimeout(() => steering && live?.steer(steering), 50);
  });
  pi.on('session_before_compact', (_, context) => {
    if (context.model?.provider === provider) return { cancel: true };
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
      try {
        const history = context.messages.filter(m => m.role !== 'system');
        const delegated = process.env.PI_HERDR_SUBAGENTS_CHILD === '1';
        const key = createHash('sha256').update(JSON.stringify([host.cwd, host.sessionManager.getSessionId(), provider, launch])).digest('hex');
        const dir = join(getAgentDir(), 'acp-sessions');
        const file = join(dir, key + '.json');
        const persist = !delegated && !!host.sessionManager.getSessionFile();
        const saved: Checkpoint | undefined = persist && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : memory;
        let start = unseen(history, saved);
        options.signal?.throwIfAborted();
        if (delegated || !live || live.closed || !start || current !== saved?.sessionId) {
          reset();
          if (delegated) {
            const dir = process.env.PI_HERDR_SUBAGENTS_TASK_DIR;
            if (!dir) throw new Error('Missing Herdr task directory');
            if (launch.args.some(arg => arg.startsWith('--agent'))) throw new Error('Herdr selects its own ACP agent');
            child = await herdrChild(pi, dir);
          }
          else worktree = await worktreeBridge(pi, host, () => { switching = true; live?.steer(() => true); });
          live = connect(child ? { ...launch, args: [...launch.args, '--agent', child.name] } : launch, host.cwd);
          const servers = child ? [child.mcp] : worktree ? [worktree.mcp] : [];
          current = await live.open(start && !child ? saved?.sessionId : undefined, servers, options.signal);
          if (current !== saved?.sessionId) start = 0;
        }
        const variants = model.thinkingLevelMap;
        const level = typeof options.reasoning === 'string' ? options.reasoning : 'medium';
        const wire = Object.entries(variants ?? {}).find(([name]) => name === level)?.[1] ?? Object.values(variants ?? {}).find(Boolean) ?? model.id;
        // Do not resume a conversation whose last native turn has uncertain side effects.
        if (saved && persist) unlinkSync(file);
        memory = undefined;
        await options.onResponse?.({ status: 200, headers: {} }, model);
        writer.start();
        if (steering) live.steer(steering);
        const result = await live.prompt({ history, start, model: wire, signal: options.signal, update: writer.update,
          payload: async blocks => options.onPayload?.(blocks, model),
          async question(questions, signal) {
            if (!host.hasUI || child) return;
            return answerQuestions(host.ui, questions, signal);
          },
          async permission(request, signal) {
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
        if (result.stopReason === 'cancelled' && !result.steered) throw new DOMException('Cancelled', 'AbortError');
        if (result.stopReason === 'refusal') throw new Error('Antigravity refused this request');
        const next = checkpoint(history, current!, writer.message.responseId!);
        if (persist) {
          mkdirSync(dir, { mode: 0o700, recursive: true });
          const temp = file + '.' + crypto.randomUUID();
          writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
          renameSync(temp, file);
        } else if (!child) memory = next;
        writer.finish(result);
      } catch (error) {
        reset();
        throw error;
      } finally {
        // A switch moves Pi to a new session and cwd; the next AGY process starts there.
        if (child || switching) reset();
        busy = false; steering = undefined; switching = false;
      }
    }
    void run().catch(writer.fail);
    return writer.stream;
  }
  const source = 'Local Antigravity CLI';
  const adapter: Provider = {
    id: provider, name: 'Antigravity (ACP)', baseUrl: 'stdio://acp',
    auth: { apiKey: { name: source, async check() { return { type: 'api_key', source }; }, async resolve() { return { auth: {}, source }; } } },
    getModels: () => catalog, stream, streamSimple: stream,
    // `agy models` takes seconds. Startup restores Pi's stored catalog; interactive Pi refreshes it in the
    // background. Only a run without a stored catalog waits for the CLI.
    async refreshModels(context) {
      const stored = context.stored?.models.filter((m): m is Model<'pi-acp'> => m.provider === provider && 'api' in m && m.api === 'pi-acp');
      if (stored?.length) {
        if (!await context.publish({ update: () => { catalog = stored; } }) || !context.allowNetwork) return;
      } else if (catalog.length && !context.allowNetwork) return;
      const fresh = await (listing ??= discover(provider, launch.command).finally(() => { listing = undefined; }));
      if (context.signal.aborted) return;
      await context.publish({ persist: { models: fresh, checkedAt: Date.now() }, update: () => { catalog = fresh; } });
    },
  };
  pi.registerProvider(adapter);
}

export default function acp(pi: ExtensionAPI) {
  const agents = settings(join(getAgentDir(), 'acp.json'));
  installRenderer(pi);
  for (const [id, launch] of Object.entries(agents)) runtime(pi, id, launch);
}
