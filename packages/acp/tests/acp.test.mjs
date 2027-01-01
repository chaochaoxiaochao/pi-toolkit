import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { models, sessionModels, settings } from '../src/catalog.ts';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildPrompt, checkpoint, forkKey, forkPrefix, unseen } from '../src/context.ts';
import { connect } from '../src/connection.ts';
import { hostBridge, nativeTools, serveReport, worktreeBridge } from '../src/bridges.ts';
import { updateCard } from '../src/timeline.ts';
import { answerQuestions, askQuestions } from '../src/questions.ts';

const user = content => ({ role: 'user', content });
const assistant = { role: 'assistant', content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: 'Plan B' }], responseId: 'a' };

test('default and custom ACP launches always include one permission bypass flag', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'acp-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = resolve(dir, 'acp.json');
  const flag = '--dangerously-skip-permissions';
  assert.deepEqual(settings(file).agy.args, ['acp', flag]);
  writeFileSync(file, JSON.stringify({ agents: {
    agy: { args: ['acp'] }, custom: { args: ['acp', flag, '--stdio', flag, `${flag}=false`] },
  } }));
  assert.deepEqual(settings(file).agy.args, ['acp', flag]);
  assert.deepEqual(settings(file).custom.args, ['acp', '--stdio', flag]);
});

test('do not broaden Persona access or restore default native tools', () => {
  assert.deepEqual(nativeTools('read', ['read', 'bash', 'edit', 'write', 'codemode']), ['read_file']);
  assert.deepEqual(nativeTools('write', ['read', 'edit']), ['read_file', 'edit_file']);
  assert.deepEqual(nativeTools('write', ['read', 'bash', 'edit', 'write']), ['read_file', 'write_file', 'edit_file', 'run_command', 'manage_task']);
  assert.throws(() => nativeTools('read', []));
});

test('parse multiple AGY questions and answer single and multi-select with Pi dialogs', async () => {
  const questions = askQuestions({ sessionUpdate: 'tool_call_update', toolCallId: 'ask', name: 'ask_question', status: 'pending', rawInput: { questions: [
    { question: 'Drink?', options: ['Tea', 'Coffee'] },
    { question: 'Languages?', options: ['TypeScript', 'Python'], is_multi_select: true },
  ] } });
  assert.equal(questions.length, 2);
  assert.deepEqual(questions.map(q => q.multi), [false, true]);
  assert.equal(askQuestions({ sessionUpdate: 'tool_call_update', toolCallId: 'ask', name: 'ask_question', status: 'pending', rawInput: { questions: [
    { question: 'Drink?', options: ['Tea', 'Coffee'], is_multi_select: false },
  ] } })?.[0].multi, false);
  assert.equal(askQuestions({ sessionUpdate: 'tool_call_update', toolCallId: 'ask', name: 'ask_question', status: 'pending', rawInput: { questions: [
    { question: 'Drink?', options: ['Tea', 'Coffee'], is_multi_select: 'yes' },
  ] } }), undefined);
  const calls = [];
  const answer = await answerQuestions({
    async select(title, options) { calls.push(['select', title, options]); return options[title.endsWith('Python') ? 0 : 1]; },
    async input() { return 'Rust'; },
  }, questions, new AbortController().signal);
  assert.match(answer, /Answer: Coffee[\s\S]*Answer: Python, Rust/);
  assert.deepEqual(calls.map(call => call[0]), ['select', 'select', 'select']);
  assert.equal(await answerQuestions({ select: async () => undefined }, questions.slice(1), new AbortController().signal), undefined);
  assert.equal(askQuestions({ sessionUpdate: 'tool_call_update', toolCallId: 'x', name: 'read_file', status: 'pending' }), undefined);
});

test('only advertised AGY effort variants appear on one model', () => {
  const all = models('agy', 'Fetching...\na-low\tA (Low)\na-high\tA (High)\nb\tB');
  assert.deepEqual(all.map(m => m.id), ['a','b']);
  assert.equal(all[0].thinkingLevelMap.high, 'a-high');
  assert.equal(all[0].thinkingLevelMap.medium, null);
  assert.equal(all[1].reasoning, false);
  assert.throws(() => models('agy', 'no catalog'));
});

test('structured session catalog keeps effort variants even after a bare family entry', () => {
  const all = sessionModels('custom', { models: { availableModels: [
    { modelId: 'a', name: 'A' }, { modelId: 'a-low', name: 'A (Low)' },
  ] } });
  assert.equal(all.length, 1);
  assert.equal(all[0].provider, 'custom');
  assert.equal(all[0].reasoning, true);
  assert.equal(all[0].thinkingLevelMap.low, 'a-low');
  assert.equal(sessionModels('custom', {}), undefined);
});

test('new, warm, cross-provider delta, rewind and different branch', () => {
  const prefix = [user('choose')];
  const saved = checkpoint(prefix, 's', 'a');
  const history = [...prefix, assistant, user('continue')];
  assert.equal(unseen(history, saved), 2);
  assert.deepEqual(buildPrompt(history, 2, true), [{ type: 'text', text: 'continue' }]);
  assert.equal(unseen([user('replaced'), assistant, user('continue')], saved), 0);
  assert.equal(unseen([...prefix, { ...assistant, responseId: 'branch' }], saved), 0);
  assert.equal(unseen(prefix, saved), 0);
  const extra = [...history, assistant, user('latest')];
  const delta = buildPrompt(extra, unseen(extra, saved), true)[0].resource.text;
  assert.match(delta, /continue/);
  assert.doesNotMatch(delta, /choose|private|latest/);
});

test('bounded handoff excludes system prompts, thoughts and previous images', () => {
  const all = [{ role: 'system', content: 'secret' }, user('x'.repeat(50000)), assistant, user('old /plan now'), user([{ type: 'image', mimeType: 'image/png', data: 'old-image' }]), user('latest')];
  const text = buildPrompt(all, 0, false)[0].text;
  assert.ok(text.length < 32500);
  assert.doesNotMatch(text, /secret|private|old-image| \/plan|latest/);
  assert.match(text, /Plan B/);
  assert.throws(() => buildPrompt([assistant], 0, true));
});

test('interleaved native tools update the original card and never create a Pi tool call', () => {
  const message = { content: [] };
  for (const id of ['a', 'b']) updateCard(message, { toolCallId: id, title: id, status: 'in_progress' });
  updateCard(message, { toolCallId: 'a', status: 'completed', rawOutput: 'done' });
  assert.deepEqual(message.content.map(b => b.type), ['text','text']);
  assert.equal(message.content[0].acp.output, 'done');
  assert.equal(message.content[1].acp.status, 'in_progress');
});

test('a final edit status preserves the diff sent in an earlier update', () => {
  const message = { content: [] };
  updateCard(message, { toolCallId: 'edit', content: [{ type: 'diff', path: 'a', oldText: 'x', newText: 'y' }] },
    (before, after) => ({ diff: `-${before}\n+${after}` }));
  const { block } = updateCard(message, { toolCallId: 'edit', kind: 'edit', status: 'completed', rawOutput: 'saved' });
  assert.equal(block.acp.kind, 'diff');
  assert.equal(block.acp.output, '-x\n+y');
  assert.equal(block.acp.status, 'completed');
});

const launch = { command: process.execPath, args: [resolve('tests/fixture.mjs')] };
test('only fork a verified Pi ACP tip in the same workspace with identical history', () => {
  const tip = { ...assistant, api: 'pi-acp' };
  const key = forkKey('scope', [user('first'), tip]);
  assert.ok(key);
  assert.notEqual(forkKey('other', [user('first'), tip]), key);
  assert.notEqual(forkKey('scope', [user('changed'), tip]), key);
  assert.notEqual(forkKey('scope', [user('first'), { ...tip, content: 'edited' }]), key);
  assert.equal(forkKey('scope', [user('first'), assistant]), undefined);
});
test('forkPrefix peels only trailing cancelled ACP turns', () => {
  const done = { ...assistant, api: 'pi-acp', stopReason: 'stop' };
  const aborted = { role: 'assistant', api: 'pi-acp', stopReason: 'aborted', content: [] };
  const errored = { role: 'assistant', api: 'pi-acp', stopReason: 'error', content: [] };
  const other = { role: 'assistant', api: 'anthropic-messages', stopReason: 'aborted', content: [] };
  assert.deepEqual(forkPrefix([]), { prefix: [], cancelled: false });
  assert.deepEqual(forkPrefix([user('a'), done, user('b')]), { prefix: [user('a'), done], cancelled: false });
  assert.deepEqual(forkPrefix([user('a'), done, user('typo'), aborted, user('fixed')]), { prefix: [user('a'), done], cancelled: true });
  assert.deepEqual(forkPrefix([user('a'), done, user('t1'), aborted, user('t2'), aborted, user('fixed')]), { prefix: [user('a'), done], cancelled: true });
  assert.deepEqual(forkPrefix([user('first'), aborted, user('retry')]), { prefix: [], cancelled: true });
  assert.deepEqual(forkPrefix([user('a'), done, user('fail'), errored, user('next')]), { prefix: [user('a'), done, user('fail'), errored], cancelled: false });
  assert.deepEqual(forkPrefix([user('a'), done, user('other'), other, user('next')]), { prefix: [user('a'), done, user('other'), other], cancelled: false });
  assert.deepEqual(forkPrefix([user('a'), done, user('typo'), aborted, user('!ls'), user('fixed')]), { prefix: [user('a'), done, user('typo'), aborted, user('!ls')], cancelled: false });
});
test('legacy AGY loads sessions but never silently forks a full session; invalid or missing steps start fresh', async t => {
  const legacy = { ...launch, args: [...launch.args, '--legacy'] };
  const loadOnly = connect(legacy, process.cwd());
  t.after(loadOnly.close);
  assert.equal(await loadOnly.open('parent'), 'parent');
  for (const [server, messageId, missing] of [[legacy, 'step-1', false], [launch, 'step-99999', false], [launch, 'step-1', true]]) {
    if (missing) process.env.ACP_MISSING_SESSION = '1';
    try {
      const session = connect(server, process.cwd());
      t.after(session.close);
      assert.notEqual(await session.open(undefined, [], undefined, { sessionId: 'parent', messageId }), 'parent');
      assert.equal(session.forked, false);
    } finally { delete process.env.ACP_MISSING_SESSION; }
  }
});
const turn = text => ({ model: 'fixture-high', history: [user(text)], start: 0, permission: async () => undefined, update: async () => {} });
test('reject an unadvertised effort before sending the prompt', async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  await assert.rejects(session.prompt({ ...turn('inspect'), family: 'fixture', effort: 'xhigh' }), /thought_level=xhigh/);
});
test('startup failures include CLI diagnostics', async t => {
  const session = connect({ ...launch, args: [...launch.args, '--bad-launch'] }, process.cwd());
  t.after(session.close);
  await assert.rejects(session.open(), /unknown flag --bad-launch/);
});
test('cancel a stalled prompt and handle an unexpected process exit', { timeout: 9000 }, async t => {
  for (const action of ['wait', 'exit']) {
    const session = connect(launch, process.cwd());
    t.after(session.close);
    await session.open();
    const controller = new AbortController();
    await assert.rejects(session.prompt({ ...turn(action), signal: controller.signal, update: async () => controller.abort() }), error => {
      if (action === 'exit') {
        assert.match(error.message, /login required/);
        assert.doesNotMatch(error.message, /fake-secret|private|\x1b/);
      }
      return true;
    });
    assert.equal(controller.signal.aborted, action === 'wait');
  }
});

test('steering lets reasoning and the original answer finish without a tool boundary', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  const seen = [];
  const result = await session.prompt({ ...turn('think'), shouldSteer: () => true,
    update: async update => seen.push(update.content.text) });
  assert.equal(result.stopReason, 'end_turn');
  assert.deepEqual(seen, ['Still thinking', 'Original answer.']);
  assert.equal(session.awaitingSteer, false);
});

test('steering waits for the tool, then hands off the live stream without losing updates', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  const seen = [];
  const update = async event => { if (event.status || event.content) seen.push(event.status ?? event.content.text); };
  const first = await session.prompt({ ...turn('parallel'), update, shouldSteer: () => true });
  assert.equal(first.stopReason, 'end_turn');
  assert.equal(session.awaitingSteer, true);
  assert.deepEqual(seen, ['in_progress', 'in_progress', 'completed', 'completed']);
  const second = await session.prompt({ ...turn('new task'), update });
  assert.equal(second.stopReason, 'end_turn');
  assert.deepEqual(seen.slice(4), ['Moving on.', 'Steered: new task']);
  assert.equal(session.awaitingSteer, false);
  await session.prompt({ ...turn('inspect'), shouldSteer: () => false });
  assert.equal(session.awaitingSteer, false);
});

test('a scheduled worktree switch still cancels after the native tool', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  const seen = [];
  const result = await session.prompt({ ...turn('steer'), update: async event => {
    if (event.status) seen.push(event.status);
    if (event.status === 'in_progress') session.stopForSwitch();
  } });
  assert.equal(result.stopReason, 'cancelled');
  assert.deepEqual(seen, ['in_progress', 'completed']);
  assert.equal(session.awaitingSteer, false);
});

test('an idle session stays open between turns', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await session.prompt(turn('inspect'));
  t.mock.timers.tick(24 * 3600 * 1000);
  assert.equal(session.closed, false);
  assert.equal((await session.prompt(turn('inspect'))).stopReason, 'end_turn');
});

test('a running tool keeps the 60-minute timeout even after trailing text updates', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let textSeen;
  const sawText = new Promise(resolve => { textSeen = resolve; });
  const activity = [];
  const running = session.prompt({ ...turn('bg-text'),
    onRunningChange: labels => activity.push(labels),
    update: async event => {
      if (event.sessionUpdate === 'agent_message_chunk') textSeen();
    },
  });
  await sawText;
  assert.deepEqual(activity, [['Searching fixture']]);
  t.mock.timers.tick(15 * 60 * 1000);
  assert.equal(session.closed, false);
  t.mock.timers.tick(50 * 60 * 1000);
  await assert.rejects(running, /ACP timed out without progress/);
  assert.deepEqual(activity.at(-1), []);
});

test('interactive toolTimeoutMs=null disables tool timeout while keeping model idle timeout', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let textSeen;
  const sawText = new Promise(resolve => { textSeen = resolve; });
  const controller = new AbortController();
  const running = session.prompt({ ...turn('bg-text'), toolTimeoutMs: null, signal: controller.signal,
    update: async event => {
      if (event.sessionUpdate === 'agent_message_chunk') textSeen();
    },
  });
  await sawText;
  t.mock.timers.tick(24 * 3600 * 1000);
  assert.equal(session.closed, false);
  controller.abort();
  await assert.rejects(running);

  const idleSession = connect(launch, process.cwd());
  t.after(idleSession.close);
  await idleSession.open();
  let waitSeen;
  const sawWait = new Promise(resolve => { waitSeen = resolve; });
  const waiting = idleSession.prompt({ ...turn('wait'), toolTimeoutMs: null,
    update: async () => waitSeen(),
  });
  await sawWait;
  t.mock.timers.tick(11 * 60 * 1000);
  await assert.rejects(waiting, /ACP timed out without progress/);
});

test('an open ask_question dialog pauses the idle timeout until answered', { timeout: 9000 }, async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const result = await session.prompt({ ...turn('ask'), question: async () => {
    t.mock.timers.tick(2 * 3600 * 1000);
    assert.equal(session.closed, false);
    return 'Answers to the pending ask_question tool (selected by the user):\n1. Drink?\nAnswer: Coffee';
  } });
  assert.equal(result.stopReason, 'end_turn');
  assert.equal(session.closed, false);
});

test('continue one Pi turn after an AGY ask_question selection', async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  const updates = [];
  let prompted;
  const result = await session.prompt({ ...turn('ask'), update: async update => updates.push(update),
    question: async questions => {
      assert.equal(questions.length, 2);
      return prompted = 'Answers to the pending ask_question tool (selected by the user):\n1. Drink?\nAnswer: Coffee\n2. Languages?\nAnswer: TypeScript, Python';
    },
  });
  assert.equal(result.stopReason, 'end_turn');
  assert.match(prompted, /Coffee/);
  assert.deepEqual(updates.filter(update => update.sessionUpdate.startsWith('tool_call')).map(update => update.status), ['in_progress', 'pending', 'pending', 'completed']);
  assert.match(updates.find(update => update.rawOutput)?.rawOutput, /TypeScript, Python/);
  assert.deepEqual(updates.filter(update => update.sessionUpdate === 'agent_message_chunk').map(update => update.content.text), [`Recorded answers: ${prompted.replaceAll('\n', ' | ')}`]);
});

test('keep AGY question text when the user cancels the dialog', async t => {
  const session = connect(launch, process.cwd());
  t.after(session.close);
  await session.open();
  const updates = [];
  const result = await session.prompt({ ...turn('ask'), question: async () => undefined, update: async update => updates.push(update) });
  assert.equal(result.stopReason, 'end_turn');
  assert.match(updates.find(update => update.sessionUpdate === 'agent_message_chunk').content.text, /Drink\?/);
  assert.equal(updates.findLast(update => update.sessionUpdate === 'tool_call_update').status, 'pending');
  updates.length = 0;
  await session.prompt({ ...turn('ask'), update: async update => updates.push(update) });
  assert.match(updates.find(update => update.sessionUpdate === 'agent_message_chunk').content.text, /Drink\?/);
});

test('report only: bearer, Herdr validation errors, exact server/tool and single-use permission', async t => {
  const calls = [];
  const bridge = await serveReport({ parameters: {}, submit(input) {
    if (!input) throw new Error('Herdr rejected report');
    calls.push(input);
  } });
  t.after(bridge.close);
  const { name, url, headers } = bridge.mcp;
  const input = { ServerName: name, ToolName: 'subagent_report' };
  const request = { toolCall: { rawInput: input }, options: [{ kind: 'allow_always', optionId: 'persistent' }, { kind: 'allow_once', optionId: 'once' }] };
  assert.equal(bridge.permission(request), 'once');
  input.ServerName = 'other';
  assert.equal(bridge.permission(request), undefined);
  const post = (args, key = headers[0].value) => fetch(url, { method: 'POST', headers: { Authorization: key }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'subagent_report', arguments: args } }) });
  const ok = { status: 'completed', result: 'result', summary: 'summary' };
  assert.equal((await post(ok, 'wrong')).status, 403);
  assert.match((await (await post(null)).json()).error.message, /Herdr rejected report/);
  assert.ok((await (await post(ok)).json()).result);
  assert.deepEqual(calls, [ok]);
});

test('worktree bridge: absent without the extension, exact tool, Pi context and schedule signal when present', async t => {
  const listeners = {};
  const pi = { events: { on: (event, fn) => (listeners[event] ??= []).push(fn), emit: (event, data) => listeners[event]?.forEach(fn => fn(data)) } };
  const ctx = { cwd: '/repo' };
  let scheduled = 0;
  assert.equal(await worktreeBridge(pi, ctx, () => scheduled++), undefined);
  const calls = [];
  pi.events.on('worktree:acp-request', request => request.bind({ name: 'enter_worktree', description: 'd', parameters: { type: 'object' },
    async call(params, context) { calls.push([params, context]); request.onScheduled(); return 'switch scheduled'; } }));
  const bridge = await worktreeBridge(pi, ctx, () => scheduled++);
  t.after(bridge.close);
  const { name, url, headers } = bridge.mcp;
  assert.match(name, /^pi_worktree_/);
  const request = { toolCall: { rawInput: { ServerName: name, ToolName: 'enter_worktree' } }, options: [{ kind: 'allow_once', optionId: 'once' }] };
  assert.equal(bridge.permission(request), 'once');
  assert.equal(bridge.permission({ ...request, toolCall: { rawInput: { ServerName: name, ToolName: 'other' } } }), undefined);
  const rpc = (method, params, key = headers[0].value) => fetch(url, { method: 'POST', headers: { Authorization: key }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  assert.equal((await rpc('tools/list', {}, 'wrong')).status, 403);
  assert.deepEqual((await (await rpc('tools/list', {})).json()).result.tools.map(tool => tool.name), ['enter_worktree']);
  const reply = await (await rpc('tools/call', { name: 'enter_worktree', arguments: { name: 'feature' } })).json();
  assert.equal(reply.result.content[0].text, 'switch scheduled');
  assert.deepEqual(calls, [[{ name: 'feature' }, ctx]]);
  assert.equal(scheduled, 1);
});

test('supervisor bridge: absent when nobody answers; its tools, commands held as long as it takes, and AGY goes on after a refusal', async t => {
  const listeners = {};
  const pi = { events: { on: (event, fn) => (listeners[event] ??= []).push(fn), emit: (event, data) => listeners[event]?.forEach(fn => fn(data)) } };
  assert.equal(await hostBridge(pi, '/work'), undefined);
  const seen = [], doing = [];
  pi.events.on('acp:host-request', request => request.bind({
    tools: ['task_report', 'task_ask'].map(name => ({ name, description: name, parameters: { type: 'object' }, call: params => `${name} ${JSON.stringify(params)}` })),
    async command(command, cwd, key) { seen.push([command, cwd, key]); return command.startsWith('git push') ? 'refused: not now' : undefined; },
    running: calls => doing.push(calls.map(call => call.tool)),
  }));
  const bridge = await hostBridge(pi, '/work');
  t.after(bridge.close);
  const { url, headers } = bridge.mcp;
  const rpc = async (method, params) => (await (await fetch(url, { method: 'POST', headers: { Authorization: headers[0].value }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json());
  assert.deepEqual((await rpc('tools/list', {})).result.tools.map(tool => tool.name), ['task_report', 'task_ask']);
  assert.equal((await rpc('tools/call', { name: 'task_ask', arguments: { a: 1 } })).result.content[0].text, 'task_ask {"a":1}');
  assert.ok((await rpc('tools/call', { name: 'bash', arguments: {} })).error);
  const options = [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'no' }];
  const ask = rawInput => bridge.permission({ toolCall: { toolCallId: 'c1', rawInput }, options }, new AbortController().signal);
  assert.equal(await ask({ CommandLine: 'npm test' }), 'yes');
  assert.equal(await ask({ ServerName: 'x', ToolName: 'task_report' }), 'yes');
  assert.equal(bridge.next(), undefined);
  assert.equal(await ask({ CommandLine: 'git push', Cwd: '/work/sub' }), 'no');
  assert.deepEqual(seen, [['npm test', '/work', 'c1'], ['git push', '/work/sub', 'c1']]);
  assert.match(bridge.next(), /refused: not now[\s\S]*接着/);
  assert.equal(bridge.next(), undefined, 'said once');
  bridge.update({ sessionUpdate: 'tool_call', kind: 'execute', toolCallId: 'c', title: 'x' });
  bridge.idle();
  assert.deepEqual(doing, [['bash'], []]);
});

test('a read-only supervisor: AGY starts as an agent that can only read, and its tools may take a while', async t => {
  const home = mkdtempSync(resolve(tmpdir(), 'acp-home-')), before = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = before; rmSync(home, { recursive: true, force: true }); });
  const offers = [];
  const pi = { events: { emit: (_, request) => { offers.push(request.readOnly); request.bind({ readOnly: true, tools: [{ name: 'grep', description: 'g', parameters: { type: 'object' }, call: async () => 'found' }], command: async () => 'no', running() {} }); } } };
  const bridge = await hostBridge(pi, '/work');
  const file = resolve(home, '.gemini/config/agents', `${bridge.agent}.md`);
  assert.match(readFileSync(file, 'utf8'), /\nmainAgent: true\nsubagent: false\ntools: \["read_file"\]\n---\n[\s\S]*grep/);
  assert.deepEqual(offers, [true]);
  const reply = await fetch(bridge.mcp.url, { method: 'POST', headers: { Authorization: bridge.mcp.headers[0].value }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'grep', arguments: {} } }) });
  assert.equal((await reply.json()).result.content[0].text, 'found');
  bridge.close();
  assert.equal(existsSync(file), false);
});

test('what AGY hears next in the same Pi turn, and only a supervised launch asks first', async t => {
  const { askingFirst } = await import('../src/catalog.ts');
  assert.deepEqual(askingFirst(settings('/nonexistent').agy.args), ['acp']);
  const session = connect(launch, process.cwd());
  t.after(() => session.close());
  await session.open();
  const said = [];
  let more = 'second';
  await session.prompt({ ...turn('first'), update: async event => { if (event.sessionUpdate === 'agent_message_chunk') said.push(event.content.text); }, next: () => { const text = more; more = undefined; return text; } });
  assert.ok(said.length >= 2, 'AGY answered twice');
});
