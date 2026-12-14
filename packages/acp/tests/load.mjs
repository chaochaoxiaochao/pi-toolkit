import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'pi-acp-load-'));
const log = join(cwd, 'fixture.log');
const env = { ...process.env, PI_CODING_AGENT_DIR: cwd, ACP_LOG: log, ACP_ARGV_LOG: join(cwd, 'argv.log') };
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
  const argv = readFileSync(env.ACP_ARGV_LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(argv, Array(4).fill(['acp', '--dangerously-skip-permissions']));
  console.log('PASS Pi discovery, tool projection, no tool replay, no Pi system injection, restore and missing-session recovery');
} finally { rmSync(cwd, { recursive: true, force: true }); }
