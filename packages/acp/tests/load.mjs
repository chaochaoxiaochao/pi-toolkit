import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'pi-acp-load-'));
const log = join(cwd, 'fixture.log');
const env = { ...process.env, PI_CODING_AGENT_DIR: cwd, ACP_LOG: log, ACP_ARGV_LOG: join(cwd, 'argv.log'), ACP_MODELS_LOG: join(cwd, 'models.log') };
delete env.PI_HERDR_SUBAGENTS_CHILD;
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
  // Keep almost nothing so a short test session is already eligible for compaction.
  writeFileSync(join(cwd, 'settings.json'), JSON.stringify({ compaction: { keepRecentTokens: 1 } }));
  const first = run(['--approve', '--model', 'agy/fixture', '--thinking', 'high', '--mode', 'json', '-p', 'inspect']);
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
  assert.equal(requests.filter(r => r.method === 'session/load').length, 1);
  assert.equal(requests.find(r => r.method === 'session/set_model').params.modelId, 'fixture-high');
  assert.deepEqual(requests.filter(r => r.method === 'session/prompt').map(r => r.params.prompt), ['inspect','next'].map(text => [{ type:'text', text }]));
  env.ACP_MISSING_SESSION = '1';
  assert.match(run(['--approve', '-c', '-p', 'recover']), /All three checks passed/);
  const recovered = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(requests.length);
  assert.deepEqual(recovered.map(r => r.method), ['initialize','session/load','session/new','session/set_model','session/prompt']);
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
    let sent = false;
    // After the steer, the session has history Pi could compact. Turn sums above the 1M window and a
    // truncated turn must not start overflow compaction.
    const prompts = ['steer', 'long', 'truncate'];
    let compacted;
    send({ type: 'prompt', message: prompts.shift() });
    for await (const line of createInterface({ input: pi.stdout })) {
      const event = JSON.parse(line);
      if (event.type === 'message_update' && !sent && JSON.stringify(event).includes('Run slow step')) {
        sent = true;
        send({ type: 'steer', message: 'after steer' });
      }
      if (event.type === 'message_end' && event.message.role !== 'system') ended.push([event.message.role, event.message.stopReason]);
      if (event.type === 'compaction_start') compactions.push(event.reason);
      if (event.type === 'compaction_end') {
        compacted = event.result;
        if (!compacted) break;
        send({ type: 'prompt', message: 'after compact' });
      }
      if (event.type !== 'agent_settled') continue;
      if (compacted || !sent) break;
      if (!prompts.length) {
        send({ type: 'compact', customInstructions: 'not a new AGY task' });
        continue;
      }
      send({ type: 'prompt', message: prompts.shift() });
    }
    clearTimeout(timer);
    pi.kill();
    const errored = ended.find(([role, stop]) => role === 'assistant' && stop === 'error');
    return { ended, compactions, compacted, race: !sent && (startupRace.test(stderr) || !!errored) };
  }
  let session = await steerSession();
  if (session.race) { retried.push('steer'); session = await steerSession(); }
  const { ended, compactions, compacted } = session;
  assert.deepEqual(compactions, ['manual']);
  assert.equal(compacted?.details.used, 512);
  assert.deepEqual(ended, [['user', undefined], ['assistant', 'stop'], ['user', undefined], ['assistant', 'stop'],
    ['user', undefined], ['assistant', 'stop'], ['user', undefined], ['assistant', 'stop'],
    ['user', undefined], ['assistant', 'stop']]);
  const logged = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const last = logged.filter(r => r.method === 'session/prompt').slice(-3);
  assert.equal(new Set(last.map(r => r.params.sessionId)).size, 1);
  assert.deepEqual(last.map(r => r.params.prompt), ['truncate', '/compact', 'after compact'].map(text => [{ type: 'text', text }]));
  const cancelAt = logged.findIndex(r => r.method === 'session/cancel');
  const steered = logged.slice(cancelAt - 1, cancelAt + 3);
  assert.deepEqual(steered.map(r => r.method), ['session/prompt', 'session/cancel', 'session/set_model', 'session/prompt']);
  assert.equal(new Set(steered.map(r => r.params.sessionId)).size, 1);
  assert.equal(steered.at(-1).params.prompt.at(-1).text, 'after steer');
  if (retried.length) console.log(`retried after Pi startup race (earendil-works/pi#8810): ${retried.join(', ')}`);
  console.log('PASS Pi discovery, tool projection, no tool replay, no Pi system injection, restore, missing-session recovery, cached model catalog, context usage and steering');
} finally { rmSync(cwd, { recursive: true, force: true }); }
