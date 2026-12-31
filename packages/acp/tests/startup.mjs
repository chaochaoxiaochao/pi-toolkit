// The configured AGY model must be the startup model every time, also while other providers register and refresh.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import '../../herdr-subagents/tests/runtime.mjs';

const root = mkdtempSync(join(tmpdir(), 'pi-acp-startup-'));
const agy = join(root, 'agy'), other = join(root, 'other.ts');
writeFileSync(agy, `#!/bin/sh\n[ "$1" = models ] && echo asked >> "${root}/asked" && sleep 0.3 && printf 'neon-high\\tNeon (High)\\n'\n`, { mode: 0o755 });
writeFileSync(other, `export default pi => { for (const id of ['aa', 'zz']) pi.registerProvider(id, { baseUrl: 'http://127.0.0.1:1', api: 'openai-completions', apiKey: 'x',
  models: [{ id: 'fallback', name: 'F', reasoning: false, input: ['text'], contextWindow: 1000, maxTokens: 10, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] }); };`);
process.env.PI_CODING_AGENT_DIR = root;
const pi = await import('@earendil-works/pi-coding-agent');
let store;
async function start(stored) {
  const agentDir = join(root, 'agent');
  rmSync(agentDir, { recursive: true, force: true, maxRetries: 3 });
  mkdirSync(agentDir);
  process.env.PI_CODING_AGENT_DIR = agentDir;
  writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'agy', defaultModel: 'neon', extensions: [resolve('extensions/acp.ts'), other] }));
  writeFileSync(join(agentDir, 'acp.json'), JSON.stringify({ agents: { agy: { command: agy } } }));
  if (stored) writeFileSync(join(agentDir, 'models-store.json'), stored);
  const services = await pi.createAgentSessionServices({ cwd: root, agentDir });
  const { session } = await pi.createAgentSessionFromServices({ services, sessionManager: pi.SessionManager.inMemory(root) });
  const model = `${session.model?.provider}/${session.model?.id}`, known = services.modelRuntime.hasConfiguredAuth('agy');
  session.dispose();
  await services.modelRuntime.refresh({ allowNetwork: false });
  store = readFileSync(join(agentDir, 'models-store.json'), 'utf8');
  return `${model} ${known}`;
}
try {
  assert.equal(await start(), 'agy/neon true', 'without a stored list Pi waits for AGY');
  assert.deepEqual(JSON.parse(store).agy.models.map(m => m.id), ['neon'], 'and keeps the list');
  const kept = store, asked = readFileSync(join(root, 'asked'), 'utf8');
  for (let i = 0; i < 60; i++) assert.equal(await start(kept), 'agy/neon true', `start ${i + 1}`);
  assert.equal(readFileSync(join(root, 'asked'), 'utf8'), asked, 'a stored list needs no slow question');
  console.log('PASS the configured AGY model is the startup model in 60 of 60 starts');
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
process.exit();
