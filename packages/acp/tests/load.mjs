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
const run = args => execFileSync(process.env.PI_TEST_BINARY || 'pi', ['-ne', '-ns', '--no-mcp', '-e', resolve('extensions/acp.ts'), ...args], { cwd, env, encoding: 'utf8', timeout: 25000 });
try {
  writeFileSync(join(cwd, 'acp.json'), JSON.stringify({ agents: { agy: { command: resolve('tests/fixture.mjs') } } }));
  writeFileSync(join(cwd, 'AGENTS.md'), 'LOCAL_PI_SENTINEL');
  const first = run(['--approve', '--model', 'agy/fixture', '--thinking', 'high', '--mode', 'json', '-p', 'inspect']);
  const events = first.trim().split('\n').map(line => JSON.parse(line));
  const message = events.find(event => event.type === 'message_end' && event.message.role === 'assistant')?.message;
  assert.equal(message.stopReason, 'stop');
  assert.deepEqual(message.content.map(block => block.acp?.kind ?? block.type), ['thinking', 'text', 'read', 'text', 'execute', 'text']);
  assert.ok(!events.some(event => event.type === 'tool_execution_start'));
  assert.match(run(['--approve', '-c', '-p', 'next']), /All three checks passed/);
  // The first run lists models once; later runs start from Pi's stored catalog.
  assert.equal(readFileSync(env.ACP_MODELS_LOG, 'utf8'), 'models\n');
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'models-store.json'), 'utf8')).agy.models.map(m => m.id), ['fixture']);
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
  const usage = () => run(['--approve', '--no-session', '--model', 'agy/fixture', '--mode', 'json', '-p', 'usage']).trim().split('\n')
    .map(line => JSON.parse(line)).find(event => event.type === 'message_end' && event.message.role === 'assistant').message.usage;
  const counted = usage();
  assert.deepEqual([counted.input, counted.output, counted.cacheRead, counted.totalTokens], [38342, 783, 119961, 32350]);
  env.ACP_NO_USAGE_UPDATE = '1';
  assert.equal(usage().totalTokens, 159086);
  const argv = readFileSync(env.ACP_ARGV_LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(argv, Array(6).fill(['acp', '--dangerously-skip-permissions']));
  // A steer sent during a long AGY turn ends it after the running tool and continues the same ACP session.
  const pi = spawn(process.env.PI_TEST_BINARY || 'pi', ['-ne', '--no-session', '--no-mcp', '-e', resolve('extensions/acp.ts'), '--model', 'agy/fixture', '--mode', 'rpc'],
    { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const timer = setTimeout(() => pi.kill(), 20000);
  const send = command => pi.stdin.write(JSON.stringify(command) + '\n');
  const ended = [];
  let sent = false;
  send({ type: 'prompt', message: 'steer' });
  for await (const line of createInterface({ input: pi.stdout })) {
    const event = JSON.parse(line);
    if (event.type === 'message_update' && !sent && JSON.stringify(event).includes('Run slow step')) {
      sent = true;
      send({ type: 'steer', message: 'after steer' });
    }
    if (event.type === 'message_end' && event.message.role !== 'system') ended.push([event.message.role, event.message.stopReason]);
    if (event.type === 'agent_settled') break;
  }
  clearTimeout(timer);
  pi.kill();
  assert.deepEqual(ended, [['user', undefined], ['assistant', 'stop'], ['user', undefined], ['assistant', 'stop']]);
  const steered = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(-4);
  assert.deepEqual(steered.map(r => r.method), ['session/prompt', 'session/cancel', 'session/set_model', 'session/prompt']);
  assert.equal(new Set(steered.map(r => r.params.sessionId)).size, 1);
  assert.equal(steered.at(-1).params.prompt.at(-1).text, 'after steer');
  console.log('PASS Pi discovery, tool projection, no tool replay, no Pi system injection, restore, missing-session recovery, cached model catalog, context usage and steering');
} finally { rmSync(cwd, { recursive: true, force: true }); }
