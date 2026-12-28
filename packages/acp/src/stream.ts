import { createAssistantMessageEventStream, isContextOverflow, isRetryableAssistantError, type Api, type AssistantMessage, type Model, type StreamOptions } from '@earendil-works/pi-ai';
import { generateDiffString } from '@earendil-works/pi-coding-agent';
import type { PromptResponse, SessionUpdate } from '@agentclientprotocol/sdk/unstable';
import { updateCard } from './timeline.ts';
import { z } from 'zod';

// A steered Pi turn ends before AGY returns the old RPC's usage.
const turnUsage = z.object({
  inputTokens: z.number(), outputTokens: z.number(), totalTokens: z.number(),
  cachedReadTokens: z.number().nullish(), cachedWriteTokens: z.number().nullish(), thoughtTokens: z.number().nullish(),
});

export function output(model: Model<Api>, options: StreamOptions) {
  const stream = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: 'assistant', api: model.api, model: model.id, provider: model.provider, responseId: crypto.randomUUID(),
    timestamp: Date.now(), stopReason: 'pending', content: [],
    usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  let open: 'text' | 'thinking' | undefined;
  let context: number | undefined;
  let reported: PromptResponse['usage'];
  function endBlock() {
    if (!open) return;
    const contentIndex = message.content.length - 1;
    const block = message.content[contentIndex];
    if (block.type === 'text' || block.type === 'thinking') stream.push({ type: `${open}_end`, contentIndex,
      content: block.type === 'text' ? block.text : block.thinking, partial: message });
    open = undefined;
  }
  return {
    stream, message,
    start() { stream.push({ type: 'start', partial: message }); },
    async update(event: SessionUpdate) {
      await options.onProviderStreamEvent?.(event, model);
      if (event.sessionUpdate === 'usage_update') {
        context = event.used;
        const meta = event._meta?.antigravity as { turnUsage?: unknown } | undefined;
        reported = turnUsage.safeParse(meta?.turnUsage).data;
        return;
      }
      if (event.sessionUpdate === 'tool_call' || event.sessionUpdate === 'tool_call_update') {
        endBlock();
        const { block, index: contentIndex, fresh } = updateCard(message, event, generateDiffString);
        const frame = { contentIndex, partial: message };
        stream.push({ type: 'text_start', ...frame });
        stream.push({ type: 'text_delta', delta: fresh ? block.text : '', ...frame });
        stream.push({ type: 'text_end', content: block.text, ...frame });
        return;
      }
      if (event.sessionUpdate !== 'agent_message_chunk' && event.sessionUpdate !== 'agent_thought_chunk') return;
      if (event.content.type !== 'text') return;
      const kind = event.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thinking';
      if (kind !== open) {
        endBlock();
        open = kind;
        message.content.push(kind === 'text' ? { type: kind, text: '' } : { type: kind, thinking: '' });
        stream.push({ type: `${kind}_start`, contentIndex: message.content.length - 1, partial: message });
      }
      const contentIndex = message.content.length - 1;
      const block = message.content[contentIndex];
      const delta = event.content.text;
      if (block.type === 'text') block.text += delta;
      else if (block.type === 'thinking') block.thinking += delta;
      stream.push({ type: `${kind}_delta`, contentIndex, delta, partial: message });
    },
    finish(response: PromptResponse) {
      endBlock();
      message.rawStopReason = response.stopReason;
      const u = response.usage ?? reported;
      // AGY sums usage over every model call in the turn. Pi reads input + cacheRead as the context size
      // and starts overflow compaction above the window, so report AGY's last context size there instead.
      // The turn totals stay on `acpTurnUsage`; usage_update does not split cached input.
      if (u) {
        Object.assign(message.usage, context === undefined
          ? { input: u.inputTokens, output: u.outputTokens, cacheRead: u.cachedReadTokens ?? 0,
            cacheWrite: u.cachedWriteTokens ?? 0, totalTokens: u.totalTokens }
          : { input: context, output: u.outputTokens, cacheRead: 0, cacheWrite: 0, totalTokens: context });
        (message as AssistantMessage & { acpTurnUsage?: typeof u }).acpTurnUsage = u;
      } else if (context !== undefined) {
        message.usage.input = message.usage.totalTokens = context;
      }
      // One AGY turn spans many model calls, so Pi's compact-and-retry for a 'length' stop cannot help and
      // would drop this turn from Pi's context. `rawStopReason` keeps the reason; the renderer shows it.
      message.stopReason = 'stop';
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end();
    },
    fail(error: unknown) {
      endBlock();
      message.stopReason = options.signal?.aborted || (error instanceof Error && error.name === 'AbortError') ? 'aborted' : 'error';
      message.errorMessage = error instanceof Error ? error.message : String(error);
      // Pi classifies failures by their text. AGY may already have edited files before a disconnect.
      if (message.stopReason === 'error' && (isRetryableAssistantError(message) || isContextOverflow(message, model.contextWindow))) {
        const raw = message.errorMessage;
        message.diagnostics = [{ type: 'acp.failure', timestamp: Date.now(), error: { message: raw } }];
        const cause = /timed out without progress/i.test(raw) ? ' (no progress from ACP)' : '';
        message.errorMessage = `AGY did not complete the request${cause}. Automatic replay disabled; check for partial changes before retrying.`;
      }
      stream.push({ type: 'error', reason: message.stopReason, error: message });
      stream.end();
    },
  };
}
