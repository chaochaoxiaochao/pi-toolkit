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
const values = { model: 'other', thought_level: 'low' };
function sessionInfo() {
  const availableModels = ['fixture-low', 'fixture-high', 'other'].map(modelId => ({ modelId, name: modelId }));
  const configOptions = Object.entries(values).map(([id, currentValue]) => ({
    id, name: id, type: 'select', currentValue,
    options: (id === 'model' ? ['other', 'fixture'] : ['low', 'high']).map(value => ({ value, name: value })),
  }));
  return { models: { availableModels, currentModelId: 'other' }, configOptions };
}
const update = update => send({ method: 'session/update', params: { sessionId, update } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (process.env.ACP_LOG) appendFileSync(process.env.ACP_LOG, JSON.stringify({ method, params }) + '\n');
  const reply = result => send({ id, result });
  switch (method) {
    case 'initialize': {
      const legacy = process.argv.includes('--legacy');
      reply({ protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server', version: legacy ? '1.5.27' : '1.5.31' },
        agentCapabilities: { loadSession: true, sessionCapabilities: legacy ? { fork: {} } : { resume: {}, fork: {} }, promptCapabilities: { embeddedContext: true } } });
      break;
    }
    case 'session/fork':
      if (process.env.ACP_MISSING_SESSION) send({ id, error: { code: -32001, message: 'Session not found' } });
      else if (params._meta?.jetbrains?.air?.fork?.messageId !== 'step-1') send({ id, error: { code: -32602, message: 'Invalid step' } });
      else { sessionId = randomUUID(); reply({ sessionId, ...sessionInfo() }); }
      break;
    case 'session/new': sessionId = randomUUID(); reply({ sessionId, ...sessionInfo() }); break;
    case 'session/resume':
      if (process.argv.includes('--legacy')) throw new Error('unexpected resume on load-only server');
    case 'session/load':
      if (process.env.ACP_MISSING_SESSION) send({ id, error: { code: -32001, message: 'Session not found' } });
      else { sessionId = params.sessionId; reply(sessionInfo()); }
      break;
    case 'session/set_config_option':
      values[params.configId] = params.value;
      reply({ configOptions: sessionInfo().configOptions });
      break;
    case 'session/set_model': reply({}); break;
    case 'session/prompt': {
      const prompt = params.prompt.at(-1).text;
      const text = text => update({ sessionUpdate: 'agent_message_chunk', messageId: prompt === 'inspect' ? 'step-1' : 'step-3', content: { type: 'text', text } });
      if (prompt === 'disconnect' || prompt === 'timeout') {
        text('Work started.');
        send({ id, error: { code: -32603, message: prompt === 'timeout' ? 'ACP timed out without progress' : 'ACP connection closed' } });
        break;
      }
      if (pending) {
        pending('end_turn');
        pending = undefined;
        text('Steered: ' + prompt);
        reply({ stopReason: 'end_turn' });
        break;
      }
      if (prompt === 'think') {
        update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Still thinking' } });
        const timer = setTimeout(() => {
          pending = undefined;
          text('Original answer.');
          reply({ stopReason: 'end_turn' });
        }, 300);
        pending = stopReason => { clearTimeout(timer); reply({ stopReason }); };
        break;
      }
      if (prompt === '/compact') {
        update({ sessionUpdate: 'usage_update', used: 512, size: 1048576 });
        reply({ stopReason: 'end_turn' });
        break;
      }
      if (prompt === 'ask') {
        const questions = [
          { options: ['Tea', 'Coffee'], question: 'Drink?' },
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
      if (prompt === 'hold' || prompt === 'truncate' || prompt === 'bg-text') {
        update({ sessionUpdate: 'tool_call', toolCallId: 'search', kind: 'search', title: 'Searching fixture', status: 'in_progress' });
        if (prompt === 'bg-text') text('Waiting in background.');
        if (prompt === 'truncate') reply({ stopReason: 'max_tokens' });
        else pending = stopReason => reply({ stopReason });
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
      if (prompt === 'steer' || prompt === 'parallel') {
        const turnUsage = { inputTokens: 798, outputTokens: 26, totalTokens: 824 };
        update({ sessionUpdate: 'usage_update', used: 800, size: 1048576, _meta: { antigravity: { turnUsage } } });
        // AGY keeps streaming after the tool and acknowledges the first RPC on the next prompt.
        update({ sessionUpdate: 'tool_call', toolCallId: 'slow', kind: 'execute', title: 'Run slow step', status: 'in_progress' });
        if (prompt === 'parallel') {
          update({ sessionUpdate: 'tool_call', toolCallId: 'fast', kind: 'read', title: 'Read', status: 'in_progress' });
          update({ sessionUpdate: 'tool_call_update', toolCallId: 'fast', status: 'completed' });
        }
        setTimeout(() => {
          update({ sessionUpdate: 'tool_call_update', toolCallId: 'slow', status: 'completed', rawOutput: 'slow done' });
          text('Moving on.');
        }, 300);
        pending = stopReason => reply({ stopReason });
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
    case 'session/cancel': pending?.('cancelled'); pending = undefined; break;
    default: if (id != null) send({ id, error: { code: -32601, message: 'not supported' } });
  }
}
