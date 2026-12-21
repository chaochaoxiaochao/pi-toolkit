import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const pi = spawn(process.env.PI_TEST_BINARY || 'pi', ['-ne', '-ns', '--no-session', '--offline', '--no-mcp', '-e', './extensions/agy-account-pool.ts', '--mode', 'rpc'], { stdio: ['pipe', 'pipe', 'inherit'] });
const timer = setTimeout(() => pi.kill(), 20000);
let switched = false;
try {
  pi.stdin.write(JSON.stringify({ type: 'prompt', message: '/agy_pool use 2' }) + '\n');
  for await (const line of createInterface({ input: pi.stdout })) {
    const event = JSON.parse(line);
    if (event.type !== 'extension_ui_request' || event.method !== 'notify') continue;
    assert.match(event.message, /Active: bob@example.com/);
    switched = true;
    break;
  }
  assert.ok(switched);
  const status = execFileSync('./bin/agy-pool', ['status'], { encoding: 'utf8' });
  assert.match(status, /Active: bob@example.com/);
  assert.match(status, /86% remaining/);
  assert.doesNotMatch(status, /fixture-/);
  console.log('PASS Pi command, private login keyring and CLI quota');
} finally {
  clearTimeout(timer);
  pi.kill();
}
