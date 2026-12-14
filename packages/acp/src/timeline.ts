import type { SessionUpdate } from '@agentclientprotocol/sdk/unstable';
import type { AssistantMessage, TextContent } from '@earendil-works/pi-ai';

export type Card = { id: string; title: string; kind: string; path?: string; command?: string; status: string; output: string };
export type Activity = TextContent & { acp: Card };

// A tool already executed by the remote agent must never enter Pi as a ToolCall.
// The short text survives export and handoff even without the TUI extension.
export function updateCard(message: AssistantMessage, update: Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>,
  diff: (before: string, after: string) => { diff: string }) {
  let block = message.content.find((b): b is Activity => b.type === 'text' && (b as Activity).acp?.id === update.toolCallId);
  const fresh = !block;
  if (!block) {
    block = { type: 'text', text: '', acp: { id: update.toolCallId, title: 'Tool', kind: 'other', status: 'pending', output: '' } };
    message.content.push(block);
  }
  const card = block.acp;
  card.title = update.title ?? card.title;
  if (card.kind !== 'diff') card.kind = update.kind ?? card.kind;
  card.status = update.status ?? card.status;
  const input = update.rawInput as Record<string, unknown> | undefined;
  const path = update.locations?.[0]?.path ?? input?.Path ?? input?.path;
  if (typeof path === 'string') card.path = path;
  const command = input?.CommandLine ?? input?.command ?? input?.Command;
  if (typeof command === 'string') card.command = command;
  const hasDiff = update.content?.some(item => item.type === 'diff');
  const output = update.content?.map(item => {
    if (item.type === 'content' && item.content.type === 'text') return item.content.text;
    if (item.type === 'diff') {
      card.path = item.path;
      card.kind = 'diff';
      return diff(item.oldText ?? '', item.newText).diff;
    }
  }).filter(Boolean).join('\n') || (typeof update.rawOutput === 'string' ? update.rawOutput : '');
  if (output && (card.kind !== 'diff' || hasDiff)) card.output = output.length > 32000 ? `[truncated]\n${output.slice(-32000)}` : output;
  block.text = `\n[${card.title}]\n`;
  return { block, fresh, index: message.content.indexOf(block) };
}
