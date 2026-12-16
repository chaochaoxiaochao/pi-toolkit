import {
  AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, createBashToolDefinition, renderDiff,
  type ExtensionAPI,
} from '@earendil-works/pi-coding-agent';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { Text, type TUI } from '@earendil-works/pi-tui';
import type { Activity, Card } from './timeline.ts';

function renderTool(card: Card, cwd: string, streaming: boolean, expanded: boolean) {
  const read = card.kind === 'read' && card.path;
  const bash = card.kind === 'execute' && card.command;
  const definition = read ? createReadToolDefinition(cwd) : bash ? createBashToolDefinition(cwd) : {
    name: card.title,
    renderCall: () => new Text(card.title, 0, 0),
    renderResult: (result: { content: { type: string; text?: string }[] }, { expanded }: { expanded: boolean }) => {
      const output = result.content[0]?.text ?? '';
      const lines = output.split('\n');
      const visible = expanded || lines.length <= 8 ? output : lines.slice(0, 8).join('\n') + `\n… ${lines.length - 8} more`;
      return new Text(card.kind === 'diff' ? renderDiff(visible) : visible, 0, 0);
    },
  };
  const args = read ? { path: card.path } : bash ? { command: card.command } : {};
  // Text-only snapshots: Pi already requests a render on every message update.
  const component = new ToolExecutionComponent(definition?.name ?? card.title, card.id, args,
    { showImages: false }, definition, { requestRender() {} } as TUI, cwd);
  component.setArgsComplete();
  // These are disposable snapshots, not live Pi executions. Starting Pi's timer would
  // leave an interval attached to each discarded partial bash result.
  const pending = card.status === 'pending' || card.status === 'in_progress';
  component.updateResult({ content: [{ type: 'text', text: card.output || (pending && !streaming ? 'Interrupted' : '') }],
    isError: card.status === 'failed' || (pending && !streaming) }, pending && streaming);
  component.setExpanded(expanded);
  return component;
}

// Pi has no provider-owned inline component hook. Keep the patch scoped to our
// transcript, including replay, and leave ordinary AssistantMessage rendering alone.
export function installRenderer(pi: ExtensionAPI) {
  const proto = AssistantMessageComponent.prototype;
  const original = proto.updateContent;
  let expanded = () => false;
  let cwd = process.cwd();
  function update(this: AssistantMessageComponent & { setExpanded?: (value: boolean) => void }, message: AssistantMessage, isStreaming?: boolean) {
    // ACP records a truncated AGY turn as 'stop' for Pi's session logic; still show Pi's truncation notice.
    if (message.api === 'pi-acp' && message.stopReason === 'stop' && ['max_tokens', 'max_turn_requests'].includes(message.rawStopReason ?? '')) {
      message = { ...message, stopReason: 'length' };
    }
    original.call(this, message, isStreaming);
    if (message.api !== 'pi-acp' || !message.content.some(b => (b as Activity).acp)) return;
    this.clear();
    const cards: ToolExecutionComponent[] = [];
    const fields = this as any;
    const streaming = fields.isStreaming;
    let from = 0;
    const segment = (to: number, last: boolean) => {
      if (from === to && !(last && ['length', 'aborted', 'error'].includes(message.stopReason))) return;
      const part = new AssistantMessageComponent(undefined, fields.hideThinkingBlock, fields.markdownTheme,
        fields.hiddenThinkingLabel, fields.outputPad, fields.markdownTransformers);
      original.call(part, { ...message, errorMessage: last ? message.errorMessage : undefined,
        stopReason: last ? message.stopReason : 'stop', content: message.content.slice(from, to) }, streaming);
      this.addChild(part);
    };
    for (const [index, block] of message.content.entries()) {
      const card = (block as Activity).acp;
      if (!card) continue;
      segment(index, false);
      const component = renderTool(card, cwd, streaming, expanded());
      this.addChild(component);
      cards.push(component);
      from = index + 1;
    }
    segment(message.content.length, true);
    this.setExpanded = value => cards.forEach(card => card.setExpanded(value));
  }
  // Pi can rebuild the history before session_start on /reload, /resume and /fork.
  proto.updateContent = update;
  pi.on('session_start', (_, ctx) => {
    cwd = ctx.cwd;
    expanded = () => ctx.ui.getToolsExpanded();
    proto.updateContent = update;
  });
  pi.on('session_shutdown', () => { if (proto.updateContent === update) proto.updateContent = original; });
}
