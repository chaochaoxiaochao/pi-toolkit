import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runHerdrSubagentsBatch } from '../../herdr-subagents/src/batch-runner.ts';
import { CliHerdrAutomation } from '../../herdr-subagents/src/herdr.ts';
import { waitFor } from '../../herdr-subagents/tests/wait-for.mjs';

assert.equal(process.env.HERDR_ENV, '1');
const cwd = mkdtempSync(join(tmpdir(), 'pi-acp-herdr-'));
console.log(cwd);
writeFileSync(join(cwd, 'fixture.py'), 'def is_even(n):\n    return n % 2 != 0\n');
const herdr = new CliHerdrAutomation();
const tasks = ['reviewer', 'explorer'].map(agent => ({
  agent, name: `ACP ${agent}`, access: 'read', model: process.env.ACP_TEST_MODEL ?? 'agy/gemini-4-neon', thinking: 'low',
  tools: ['read'], skills: [], extensions: [resolve('extensions/acp.ts')],
  systemPrompt: readFileSync(`../herdr-subagents/agents/${agent}.md`, 'utf8').split('---\n').slice(2).join('---\n'),
  prompt: 'Read fixture.py. Does is_even return true for 2? Cite the line in your result. Submit subagent_report.',
}));
const result = await runHerdrSubagentsBatch(tasks, { cwd, herdr, concurrency: 2, maxConcurrency: 2, label: 'ACP smoke', signal: AbortSignal.timeout(90000) });
console.log(result.status, result.tasks.map(t => t.summary));
assert.equal(result.effectiveConcurrency, 2);
assert.equal(result.status, 'completed');
for (const task of result.tasks) {
  assert.equal(task.status, 'completed');
  await waitFor(async () => !(await herdr.paneExists(task.paneId)), 'pane cleanup', 10000);
}
assert.equal(readFileSync(join(cwd, 'fixture.py'), 'utf8'), 'def is_even(n):\n    return n % 2 != 0\n');

const worker = await runHerdrSubagentsBatch([{
  ...tasks[0], agent: 'worker', name: 'ACP worker', access: 'write', tools: ['read', 'edit'],
  systemPrompt: readFileSync('../herdr-subagents/agents/worker.md', 'utf8').split('---\n').slice(2).join('---\n'),
  prompt: 'Read fixture.py and use edit_file to replace != with == on line 2. Make no other changes. Verify by reading the file and submit subagent_report.',
}], { cwd, herdr, concurrency: 1, maxConcurrency: 1, label: 'ACP edit', signal: AbortSignal.timeout(90000) });
console.log(worker.status, worker.tasks[0].summary);
assert.equal(worker.status, 'completed');
assert.equal(readFileSync(join(cwd, 'fixture.py'), 'utf8'), 'def is_even(n):\n    return n % 2 == 0\n');
await waitFor(async () => !(await herdr.paneExists(worker.tasks[0].paneId)), 'worker cleanup', 10000);
