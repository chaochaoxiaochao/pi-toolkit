#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

if (process.argv[2] === 'models') {
  if (process.env.ACP_MODELS_LOG) appendFileSync(process.env.ACP_MODELS_LOG, 'models\n');
  console.log('fixture-low\tFixture (Low)\nfixture-high\tFixture (High)');
  process.exit(0);
}
const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
if (process.env.ACP_ARGV_LOG) appendFileSync(process.env.ACP_ARGV_LOG, JSON.stringify(process.argv.slice(2)) + '\n');
if (process.argv.includes('--bad-launch')) {
  console.error('Error: unknown flag --bad-launch');
  process.exit(2);
}
let sessionId;
let pending;
const update = update => send({ method: 'session/update', params: { sessionId, update } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (process.env.ACP_LOG) appendFileSync(process.env.ACP_LOG, JSON.stringify({ method, params }) + '\n');
  const reply = result => send({ id, result });
  switch (method) {
    case 'initialize': reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { embeddedContext: true } } }); break;
    case 'session/new': sessionId = randomUUID(); reply({ sessionId }); break;
    case 'session/load':
      if (process.env.ACP_MISSING_SESSION) send({ id, error: { code: -32001, message: 'Session not found' } });
      else { sessionId = params.sessionId; reply({}); }
      break;
    case 'session/set_model': reply({}); break;
    case 'session/prompt': {
      const prompt = params.prompt.at(-1).text;
      const text = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
      if (prompt === '/compact') {
        update({ sessionUpdate: 'usage_update', used: 512, size: 1048576 });
        reply({ stopReason: 'end_turn' });
        break;
      }
      if (prompt === 'ask') {
        const questions = [
          { is_multi_select: false, options: ['Tea', 'Coffee'], question: 'Drink?' },
          { is_multi_select: true, options: ['TypeScript', 'Python'], question: 'Languages?' },
        ];
        update({ sessionUpdate: 'tool_call', toolCallId: 'ask1', name: 'ask_question', rawInput: { questions }, status: 'in_progress', kind: 'other', title: 'Run ask_question' });
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'ask1', name: 'ask_question', rawInput: { questions }, status: 'pending', kind: 'other', title: 'Run ask_question' });
        text('Drink?\n- Tea\n- Coffee\nLanguages?\n- TypeScript\n- Python');
        reply({ stopReason: 'end_turn' });
        break;
      }
      if (prompt.startsWith('Answers to the pending ask_question tool')) {
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'ask1', name: 'ask_question', status: 'completed', kind: 'other', title: 'Run ask_question' });
        text(`Recorded answers: ${prompt.replaceAll('\n', ' | ')}`);
        reply({ stopReason: 'end_turn' });
        break;
      }
      if (prompt === 'hold' || prompt === 'truncate') {
        update({ sessionUpdate: 'tool_call', toolCallId: 'search', kind: 'search', title: 'Searching fixture', status: 'in_progress' });
        if (prompt === 'truncate') reply({ stopReason: 'max_tokens' });
        break;
      }
      if (prompt === 'exit') {
        console.error('Error: Authorization: Bearer fake-secret\nLogin failed: https://example.invalid/?code=private');
        console.error('\x1b[31mError: login required\x1b[0m');
        process.exit(4);
      }
      if (prompt === 'usage' || prompt === 'long') {
        // 'long' matches a real multi-call AGY turn whose summed cache reads exceed the 1M window.
        const turn = prompt === 'long'
          ? { inputTokens: 183024, outputTokens: 63134, cachedReadTokens: 19335889, cachedWriteTokens: 0, totalTokens: 19582047 }
          : { inputTokens: 38342, outputTokens: 783, cachedReadTokens: 119961, cachedWriteTokens: 0, totalTokens: 159086 };
        if (!process.env.ACP_NO_USAGE_UPDATE) {
          update({ sessionUpdate: 'usage_update', used: 10201, size: 1048576 });
          update({ sessionUpdate: 'usage_update', used: 32350, size: 1048576, _meta: { antigravity: { turnUsage: turn } } });
        }
        text('Counted.');
        reply({ stopReason: 'end_turn', usage: turn });
        break;
      }
      if (prompt === 'steer') {
        // A long native tool finishes, then the agent keeps working until Pi cancels it.
        update({ sessionUpdate: 'tool_call', toolCallId: 'slow', kind: 'execute', title: 'Run slow step', status: 'in_progress' });
        setTimeout(() => {
          update({ sessionUpdate: 'tool_call_update', toolCallId: 'slow', status: 'completed', rawOutput: 'slow done' });
          text('Moving on.');
        }, 300);
        pending = () => reply({ stopReason: 'cancelled' });
        break;
      }
      if (prompt === 'wait') { update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'pending' } }); break; }
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Checking the build settings.' } });
      text('Inspecting the project configuration.');
      update({ sessionUpdate: 'tool_call', toolCallId: 'read1', kind: 'read', title: 'Read package.json', status: 'in_progress', locations: [{ path: 'package.json' }] });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'read1', status: 'completed', rawOutput: '{ "scripts": { "test": "node --test" } }' });
      text('The test script uses Node.');
      update({ sessionUpdate: 'tool_call', toolCallId: 'run1', kind: 'execute', title: 'Run tests', rawInput: { CommandLine: 'npm test' }, status: 'in_progress' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'run1', status: 'completed', rawOutput: 'tests 3\npass 3\nfail 0' });
      text('All three checks passed.');
      reply({ stopReason: 'end_turn' });
      break;
    }
    case 'session/cancel': pending?.(); pending = undefined; break;
    default: if (id != null) send({ id, error: { code: -32601, message: 'not supported' } });
  }
}
