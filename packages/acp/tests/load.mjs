import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { copyFileSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'pi-acp-load-'));
const log = join(cwd, 'fixture.log');
const env = { ...process.env, HOME: cwd, PI_CODING_AGENT_DIR: cwd, ACP_LOG: log, ACP_ARGV_LOG: join(cwd, 'argv.log'), ACP_MODELS_LOG: join(cwd, 'models.log') };
delete env.PI_HERDR_SUBAGENTS_CHILD;
mkdirSync(join(cwd, '.gemini'));
const generation = join(cwd, '.gemini', 'pi-agy-generation');
// Pi 1.10 can resolve the startup model before an extension provider's catalog is published
// (earendil-works/pi#8810). Retry a launch once only for that failure; every other failure still fails.
const startupRace = /Model "[^"]+" not found|No models available|No API key found for the selected model/;
const retried = [];
function run(args, retry = true) {
  try {
    return execFileSync(process.env.PI_TEST_BINARY || 'pi', ['-ne', '-ns', '--no-mcp', '-e', resolve('extensions/acp.ts'), ...args], { cwd, env, encoding: 'utf8', timeout: 25000, stdio: 'pipe' });
  } catch (error) {
    if (!retry || !startupRace.test(`${error.stderr}${error.stdout}`)) throw error;
    retried.push(args.at(-1));
    return run(args, false);
  }
}
try {
  writeFileSync(join(cwd, 'acp.json'), JSON.stringify({ agents: { agy: { command: resolve('tests/fixture.mjs') } } }));
  writeFileSync(join(cwd, 'AGENTS.md'), 'LOCAL_PI_SENTINEL');
  const first = run(['-e', resolve('tests/render-check.ts'), '--approve', '--model', 'agy/fixture', '--thinking', 'high', '--mode', 'json', '-p', 'inspect']);
  assert.equal(readFileSync(join(cwd, 'render-timers.txt'), 'utf8'), '0');
  mkdirSync(join(cwd, 'snapshots'));
  const snapshot = join(cwd, 'snapshots', 'first.jsonl');
  const file = readdirSync(join(cwd, 'sessions'), { recursive: true }).find(f => f.endsWith('.jsonl') && readFileSync(join(cwd, 'sessions', f), 'utf8').includes('"role":"assistant"'));
  copyFileSync(join(cwd, 'sessions', file), snapshot);
  const events = first.trim().split('\n').map(line => JSON.parse(line));
  const message = events.find(event => event.type === 'message_end' && event.message.role === 'assistant')?.message;
  assert.equal(message.stopReason, 'stop');
  assert.deepEqual(message.content.map(block => block.acp?.kind ?? block.type), ['thinking', 'text', 'read', 'text', 'execute', 'text']);
  assert.ok(!events.some(event => event.type === 'tool_execution_start'));
  assert.match(run(['--approve', '-c', '-p', 'next']), /All three checks passed/);
  // Later runs start from Pi's stored catalog and do not list models again.
  const listed = readFileSync(env.ACP_MODELS_LOG, 'utf8');
  assert.match(listed, /^(models\n)+$/);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'models-store.json'), 'utf8')).agy.models.map(m => m.id), ['fixture']);
  assert.equal(readFileSync(env.ACP_MODELS_LOG, 'utf8'), listed);
  const requests = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(requests.filter(r => r.method === 'session/new').length, 1);
  assert.equal(requests.filter(r => r.method === 'session/resume').length, 1);
  assert.deepEqual(requests.filter(r => r.method === 'session/set_config_option').slice(0, 2)
    .map(({ params }) => [params.configId, params.value]), [['model', 'fixture'], ['thought_level', 'high']]);
  assert.ok(!requests.some(r => r.method === 'session/set_model'));
  assert.deepEqual(requests.filter(r => r.method === 'session/prompt').map(r => r.params.prompt), ['inspect','next'].map(text => [{ type:'text', text }]));
  env.ACP_MISSING_SESSION = '1';
  assert.match(run(['--approve', '-c', '-p', 'recover']), /All three checks passed/);
  const recovered = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(requests.length);
  assert.deepEqual(recovered.map(r => r.method), ['initialize','session/resume','session/new','session/set_config_option','session/set_config_option','session/prompt']);
  const blocks = recovered.at(-1).params.prompt;
  assert.match(blocks[0].resource.text, /inspect/);
  assert.equal(blocks.at(-1).text, 'recover');
  run(['--no-approve', '--no-session', '--model', 'agy/fixture', '-p', 'untrusted']);
  const turnEvents = prompt => run(['--approve', '--no-session', '--model', 'agy/fixture', '--mode', 'json', '-p', prompt]).trim().split('\n').map(line => JSON.parse(line));
  const reply = events => events.find(event => event.type === 'message_end' && event.message.role === 'assistant').message;
  // Pi reads input + cacheRead as the context size, so it carries AGY's last context size, not the turn sums.
  const counted = reply(turnEvents('usage'));
  assert.deepEqual([counted.usage.input, counted.usage.output, counted.usage.cacheRead, counted.usage.totalTokens], [32350, 783, 0, 32350]);
  assert.equal(counted.acpTurnUsage.cachedReadTokens, 119961);
  assert.equal(reply(turnEvents('truncate')).rawStopReason, 'max_tokens');
  env.ACP_NO_USAGE_UPDATE = '1';
  const unreported = reply(turnEvents('usage')).usage;
  assert.deepEqual([unreported.input, unreported.cacheRead, unreported.totalTokens], [38342, 119961, 159086]);
  delete env.ACP_NO_USAGE_UPDATE;
  const argv = readFileSync(env.ACP_ARGV_LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  // Every AGY launch, including one from a retried run, adds the permission bypass exactly once.
  assert.ok(argv.length >= 7 && argv.length <= 7 + retried.length, String(argv.length));
  assert.deepEqual(argv, Array(argv.length).fill(['acp', '--dangerously-skip-permissions']));
  delete env.ACP_MISSING_SESSION;
  assert.match(run(['--approve', '--fork', snapshot, '-p', 'branch']), /All three checks passed/);
  const forked = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const fork = forked.find(r => r.method === 'session/fork');
  assert.equal(fork.params.sessionId, requests.find(r => r.method === 'session/prompt').params.sessionId);
  assert.equal(fork.params._meta.jetbrains.air.fork.messageId, 'step-1');
  assert.notEqual(forked.at(-1).params.sessionId, fork.params.sessionId);
  assert.deepEqual(forked.at(-1).params.prompt, [{ type: 'text', text: 'branch' }]);
  // Account switch invalidates both persisted resume and pre-switch fork points.
  writeFileSync(generation, 'a'.repeat(32));
  const beforeSwitch = forked.length;
  assert.match(run(['--approve', '-c', '-p', 'switched']), /All three checks passed/);
  const switched = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(beforeSwitch);
  assert.deepEqual(switched.map(r => r.method), ['initialize', 'session/new', 'session/set_config_option', 'session/set_config_option', 'session/prompt']);
  assert.match(switched.at(-1).params.prompt[0].resource.text, /branch/);
  const beforeForkSwitch = beforeSwitch + switched.length;
  assert.match(run(['--approve', '--fork', snapshot, '-p', 'fork-after-switch']), /All three checks passed/);
  const forkSwitched = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(beforeForkSwitch);
  assert.deepEqual(forkSwitched.map(r => r.method), ['initialize', 'session/new', 'session/set_config_option', 'session/set_config_option', 'session/prompt']);
  assert.match(forkSwitched.at(-1).params.prompt[0].resource.text, /inspect/);
  // An incomplete switch marker blocks AGY turns instead of silently resuming.
  writeFileSync(generation, 'pending');
  const blocked = reply(turnEvents('blocked'));
  assert.equal(blocked.stopReason, 'error');
  assert.match(blocked.errorMessage, /AGY switch incomplete/);
  writeFileSync(generation, 'a'.repeat(32));
  const timedOut = reply(turnEvents('timeout'));
  assert.equal(timedOut.stopReason, 'error');
  assert.match(timedOut.errorMessage, /no progress from ACP.*Automatic replay disabled/);
  assert.equal(timedOut.diagnostics?.[0]?.error?.message, 'ACP timed out without progress');
  // A steer sent during a long AGY turn ends it after the running tool and continues the same ACP session.
  async function steerSession() {
    const pi = spawn(process.env.PI_TEST_BINARY || 'pi', ['-ne', '--no-session', '--no-mcp', '-e', resolve('extensions/acp.ts'), '--model', 'agy/fixture', '--mode', 'rpc'],
      { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    pi.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => pi.kill(), 20000);
    const send = command => pi.stdin.write(JSON.stringify(command) + '\n');
    const ended = [];
    const compactions = [];
    const replies = [];
    let stats;
    let retriedTurn = false;
    let thinking = false;
    let sent = false;
    // After the steer, the session has history Pi could compact. Turn sums above the 1M window and a
    // truncated turn must not start overflow compaction.
    const prompts = ['steer', 'think', 'long', 'truncate'];
    let compacted;
    let switchedLive = false;
    send({ type: 'prompt', message: prompts.shift() });
    for await (const line of createInterface({ input: pi.stdout })) {
      const event = JSON.parse(line);
      if (event.type === 'auto_retry_start') { retriedTurn = true; break; }
      if (event.type === 'response' && event.command === 'get_session_stats') stats = event.data;
      if (event.type === 'message_update' && !sent && JSON.stringify(event).includes('Run slow step')) {
        sent = true;
        send({ type: 'steer', message: 'after steer' });
      }
      if (event.type === 'message_update' && !thinking && line.includes('Still thinking')) {
        thinking = true;
        send({ type: 'follow_up', message: 'last follow-up' });
        send({ type: 'steer', message: 'after thinking' });
      }
      if (event.type === 'message_end' && event.message.role === 'assistant') replies.push(event.message);
      if (event.type === 'message_end' && event.message.role !== 'system') ended.push([event.message.role, event.message.stopReason]);
      if (event.type === 'compaction_start') compactions.push(event.reason);
      if (event.type === 'compaction_end') {
        compacted = event.result;
        if (!compacted) break;
        send({ type: 'prompt', message: 'after compact' });
      }
      if (event.type !== 'agent_settled') continue;
      if (!sent || replies.at(-1)?.stopReason === 'error') break;
      if (compacted && !switchedLive) {
        switchedLive = true;
        writeFileSync(generation, 'b'.repeat(32));
        send({ type: 'prompt', message: 'switched-live' });
        continue;
      }
      if (switchedLive) {
        send({ type: 'prompt', message: 'disconnect' });
        continue;
      }
      if (!stats) send({ type: 'get_session_stats' });
      if (!prompts.length) {
        send({ type: 'compact', customInstructions: 'not a new AGY task' });
        continue;
      }
      send({ type: 'prompt', message: prompts.shift() });
    }
    clearTimeout(timer);
    pi.kill();
    const errored = ended.find(([role, stop]) => role === 'assistant' && stop === 'error');
    return { ended, replies, compactions, compacted, stats, retriedTurn, race: !sent && (startupRace.test(stderr) || !!errored) };
  }
  let session = await steerSession();
  if (session.race) { retried.push('steer'); session = await steerSession(); }
  const { ended, compactions, compacted } = session;
  assert.deepEqual(compactions, ['manual']);
  assert.equal(compacted?.details.used, 512);
  assert.equal(session.stats.contextUsage.contextWindow, 1048576);
  assert.equal(session.retriedTurn, false);
  assert.match(session.replies.at(-1).errorMessage, /Automatic replay disabled/);
  assert.deepEqual(ended, [...Array(9).fill([['user', undefined], ['assistant', 'stop']]).flat(), ['user', undefined], ['assistant', 'error']]);
  assert.equal(session.replies[0].usage.totalTokens, 800);
  assert.equal(session.replies[0].acpTurnUsage.totalTokens, 824);
  assert.equal(session.replies[0].content.at(-1).acp.status, 'completed');
  assert.equal(session.replies[1].content.map(b => b.text).join(''), 'Moving on.Steered: after steer');
  assert.equal(session.replies[2].content.at(-1).text, 'Original answer.');
  const logged = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const compactPrompts = logged.filter(r => r.method === 'session/prompt').slice(-5, -2);
  assert.equal(new Set(compactPrompts.map(r => r.params.sessionId)).size, 1);
  assert.deepEqual(compactPrompts.map(r => r.params.prompt), ['truncate', '/compact', 'after compact'].map(text => [{ type: 'text', text }]));
  assert.ok(!logged.some(r => r.method === 'session/cancel'));
  const start = logged.findIndex(r => r.params?.prompt?.at(-1)?.text === 'steer');
  const steered = logged.slice(start, start + 2);
  assert.deepEqual(steered.map(r => r.method), ['session/prompt', 'session/prompt']);
  assert.equal(new Set(steered.map(r => r.params.sessionId)).size, 1);
  assert.deepEqual(logged.slice(start).filter(r => r.method === 'session/prompt').map(r => r.params.prompt.at(-1).text),
    ['steer', 'after steer', 'think', 'after thinking', 'last follow-up', 'long', 'truncate', '/compact', 'after compact', 'switched-live', 'disconnect']);
  const liveSwitchStart = logged.findIndex(r => r.params?.prompt?.at(-1)?.text === 'switched-live');
  assert.deepEqual(logged.slice(liveSwitchStart - 4, liveSwitchStart + 1).map(r => r.method),
    ['initialize', 'session/new', 'session/set_config_option', 'session/set_config_option', 'session/prompt']);
  assert.notEqual(logged[liveSwitchStart].params.sessionId, compactPrompts.at(-1).params.sessionId);
  assert.match(logged[liveSwitchStart].params.prompt[0].resource.text, /after compact/);
  // Cancelling a turn forks from the last confirmed step without replaying the cancelled prompt;
  // when step fork is unavailable, AGY falls back to a fresh session with a warning notice.
  const beforeCancel = logged.length;
  async function cancelSession() {
    const pi = spawn(process.env.PI_TEST_BINARY || 'pi', ['-ne', '--no-session', '--no-mcp', '-e', resolve('extensions/acp.ts'), '--model', 'agy/fixture', '--mode', 'rpc'],
      { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    pi.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => pi.kill(), 20000);
    const send = command => pi.stdin.write(JSON.stringify(command) + '\n');
    const stops = [];
    const notices = [];
    const queue = ['inspect', 'hold', 'hold', 'edited', 'after-fork', 'hold', 'fallback'];
    let aborted = false;
    let started = false;
    send({ type: 'prompt', message: queue.shift() });
    for await (const line of createInterface({ input: pi.stdout })) {
      const event = JSON.parse(line);
      if (event.type === 'extension_ui_request' && event.method === 'notify') notices.push(event);
      if (event.type === 'message_update' && !aborted && line.includes('Searching fixture')) {
        aborted = true;
        send({ type: 'abort' });
      }
      if (event.type === 'message_end' && event.message.role === 'assistant') {
        started = true;
        stops.push(event.message.stopReason);
      }
      if (event.type !== 'agent_settled') continue;
      if (!started || stops.at(-1) === 'error') break;
      aborted = false;
      if (!queue.length) break;
      send({ type: 'prompt', message: queue.shift() });
    }
    clearTimeout(timer);
    pi.kill();
    return { stops, notices, race: !started && startupRace.test(stderr) };
  }
  let cancelled = await cancelSession();
  if (cancelled.race) { retried.push('cancel'); cancelled = await cancelSession(); }
  assert.deepEqual(cancelled.stops, ['stop', 'aborted', 'aborted', 'stop', 'stop', 'aborted', 'stop']);
  assert.deepEqual(cancelled.notices.map(n => [n.notifyType, n.message]), [
    ['warning', 'Started a new AGY session with recent visible history only.'],
  ]);
  const cancelLog = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(beforeCancel);
  const cancelPrompts = cancelLog.filter(r => r.method === 'session/prompt');
  const inspectReq = cancelPrompts.find(r => r.params.prompt.at(-1).text === 'inspect');
  const editedReq = cancelPrompts.find(r => r.params.prompt.at(-1).text === 'edited');
  const afterForkReq = cancelPrompts.find(r => r.params.prompt.at(-1).text === 'after-fork');
  const fallbackReq = cancelPrompts.find(r => r.params.prompt.at(-1).text === 'fallback');
  const cancelForks = cancelLog.filter(r => r.method === 'session/fork');
  assert.equal(cancelForks.length, 3);
  for (const forkReq of cancelForks.slice(0, 2)) {
    assert.equal(forkReq.params.sessionId, inspectReq.params.sessionId);
    assert.equal(forkReq.params._meta.jetbrains.air.fork.messageId, 'step-1');
  }
  assert.notEqual(editedReq.params.sessionId, inspectReq.params.sessionId);
  assert.deepEqual(editedReq.params.prompt, [{ type: 'text', text: 'edited' }]);
  assert.equal(afterForkReq.params.sessionId, editedReq.params.sessionId);
  assert.deepEqual(afterForkReq.params.prompt, [{ type: 'text', text: 'after-fork' }]);
  assert.equal(cancelForks[2].params.sessionId, editedReq.params.sessionId);
  assert.equal(cancelForks[2].params._meta.jetbrains.air.fork.messageId, 'step-3');
  assert.notEqual(fallbackReq.params.sessionId, editedReq.params.sessionId);
  assert.match(fallbackReq.params.prompt[0].resource.text, /after-fork/);
  assert.equal(fallbackReq.params.prompt.at(-1).text, 'fallback');
  if (retried.length) console.log(`retried after Pi startup race (earendil-works/pi#8810): ${retried.join(', ')}`);
  console.log('PASS Pi discovery, tool projection, no tool replay, no Pi system injection, restore, missing-session recovery, cached model catalog, context usage, steering and cancel fork recovery');
} finally { rmSync(cwd, { recursive: true, force: true }); }
