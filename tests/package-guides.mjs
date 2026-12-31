import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import '../packages/background-tasks/tests/runtime.mjs';
import { settings } from '../packages/acp/src/catalog.ts';
import { loadProfile } from '../packages/claude-cage/src/profile.ts';
import { loadSettings } from '../packages/codex-edit/src/config.ts';
import { modelIsAllowed } from '../packages/codex-edit/src/model-routing.ts';
import { loadSubagentConfiguration } from '../packages/herdr-subagents/src/config.ts';
import { validateRunParams } from '../packages/herdr-subagents/src/validation.ts';

const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const repo = 'https://github.com/chaochaoxiaochao/pi-toolkit';
const examples = 'examples/personal-setup';
const configs = ['acp', 'claude-cage', 'codex-edit', 'goal', 'herdr-subagents'];
const sharedConfigs = ['mcp', 'models', 'settings', 'web-search'];
const packages = readdirSync('packages').filter(name => existsSync(`packages/${name}/package.json`));
const docs = new Set();

function checkLinks(path) {
  const content = read(path);
  assert.equal((content.match(/^```/gm) ?? []).length % 2, 0, `${path}: unclosed fence`);
  for (const [, target] of content.matchAll(/\]\(([^)]+)\)/g)) {
    const [url, anchor] = target.split('#');
    let file;
    if (!url) file = path;
    else if (url === repo || url === `${repo}/`) file = 'README.md';
    else if (url.startsWith(`${repo}/blob/main/`)) file = url.slice(`${repo}/blob/main/`.length);
    else if (url.startsWith('https://')) continue;
    else file = join(dirname(path), url);
    assert.ok(existsSync(file), `${path}: missing ${file}`);
    if (anchor) {
      const headings = [...read(file).matchAll(/^#+ (.+)$/gm)].map(([, title]) => title.toLowerCase().replaceAll(' ', '-'));
      assert.ok(headings.includes(anchor), `${path}: missing #${anchor} in ${file}`);
    }
  }
}

for (const suffix of ['.md', '.zh-CN.md']) {
  const index = `README${suffix}`;
  const setup = `${examples}/${index}`;
  const usage = `docs/usage${suffix}`;
  const config = `docs/configuration${suffix}`;
  docs.add(index);
  for (const page of [usage, config, setup]) {
    docs.add(page);
    assert.ok(read(index).includes(`/main/${page})`), `${index}: missing ${page}`);
  }
  for (const name of sharedConfigs) {
    assert.ok(read(setup).includes(`/main/${examples}/${name}.json)`), `${setup}: missing ${name}.json`);
  }
  for (const slug of packages) {
    const dir = `packages/${slug}`;
    const entry = `${dir}/${index}`;
    docs.add(entry);
    assert.ok(read(index).includes(`pi install npm:${json(`${dir}/package.json`).name}`), `${index}: ${slug}`);
    for (const guide of configs.includes(slug) ? [usage, config] : [usage]) {
      const page = `${dir}/${guide}`;
      docs.add(page);
      for (const from of [entry, usage]) assert.ok(read(from).includes(`/main/${page})`), `${from}: missing ${page}`);
    }
    if (configs.includes(slug)) {
      const file = `${examples}/${slug}.json`;
      const body = read(`${dir}/${config}`);
      assert.ok(body.includes(`/main/${file})`) && read(setup).includes(`/main/${file})`));
      const blocks = [...body.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, block]) => JSON.parse(block));
      assert.deepEqual(blocks[0], json(file), `${dir}/${config}: drift from example`);
    }
  }
}
for (const path of docs) checkLinks(path);

// Never echo a suspected secret in a failure message.
const samples = readdirSync(examples).map(name => `${examples}/${name}`);
for (const slug of packages) {
  const dir = `packages/${slug}/docs/examples`;
  if (existsSync(dir)) for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    assert.ok(!file.isSymbolicLink());
    if (file.isFile()) samples.push(join(file.parentPath, file.name));
  }
}
const unsafe = [
  /\/(?:home|Users|root)\/|[A-Z]:[\\/]Users[\\/]|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[a-z0-9_-]{12,}|\bBearer\s+\S+/i,
  /\b(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+\b|https?:\/\/[^/\s]+\.(?:internal|local|corp)\b/i,
  /["'](?:api[_-]?key|password|secret|access[_-]?token|refresh[_-]?token|authorization|account[_-]?id)["']\s*:/i,
];
for (const path of new Set([...docs, ...samples])) {
  const content = read(path);
  assert.ok(!unsafe.some(pattern => pattern.test(content)), `Review sensitive content in ${path}`);
}

const temp = mkdtempSync(join(tmpdir(), 'pi-public-guides-'));
try {
  const agent = join(temp, 'agent');
  const cwd = join(temp, 'project');
  mkdirSync(agent);
  mkdirSync(cwd);
  process.env.PI_CODING_AGENT_DIR = agent;
  process.env.PI_OFFLINE = '1';
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const { readGoalConfig } = await import('../packages/goal/extensions/goal.ts');
  const { parseGoalFile } = await import('../packages/goal/src/goal-file.ts');
  const names = [...sharedConfigs, ...configs].map(name => `${name}.json`).sort();
  assert.deepEqual(readdirSync(examples).sort(), [...names, 'README.md', 'README.zh-CN.md'].sort());
  for (const name of names) copyFileSync(join(examples, name), join(agent, name));
  const agentSettings = json(join(agent, 'settings.json'));
  assert.equal(agentSettings.theme, 'dark');
  assert.ok(Array.isArray(agentSettings.packages) && agentSettings.packages.includes('npm:@maxiaochao/pi-toolkit'));
  for (const privateKey of ['deviceId', 'lastChangelogVersion', 'extensionChangelogVersions']) {
    assert.equal(privateKey in agentSettings, false, `settings.json must omit machine state key: ${privateKey}`);
  }
  assert.deepEqual(json(join(agent, 'web-search.json')), { toolActivation: 'eager' });
  const mcp = json(join(agent, 'mcp.json'));
  assert.deepEqual(Object.keys(mcp.mcpServers).sort(), ['rea', 'tldraw']);
  const models = json(join(agent, 'models.json'));
  assert.deepEqual(Object.keys(models.providers).sort(), ['claude-cage', 'openai-codex']);
  const edit = await loadSettings(agent);
  assert.deepEqual(edit, json(join(agent, 'codex-edit.json')));
  assert.equal(modelIsAllowed({ api: 'openai-responses', id: 'gpt-example' }, edit), true);
  assert.equal(modelIsAllowed({ api: 'other', id: 'gpt-example' }, edit), false);
  assert.deepEqual(settings(join(agent, 'acp.json')), {
    agy: { adapter: 'antigravity', command: 'agy', args: ['acp', '--dangerously-skip-permissions'] },
  });
  assert.deepEqual(loadProfile(agent), { executable: '/opt/example/cage', config: '/etc/example/cage.json', servicePath: '/example/guest-home/.local/share/pi-claude-cage/service.mjs' });
  const herdr = loadSubagentConfiguration(cwd, 'packages/herdr-subagents/agents', undefined, { globalConfig: join(agent, 'herdr-subagents.json') });
  assert.deepEqual(herdr.diagnostics, []);
  assert.equal(herdr.settings.exposure, 'model-only');
  assert.equal(herdr.settings.defaultConcurrency, 1);
  assert.equal(herdr.settings.maxConcurrency, 3);
  assert.equal(herdr.settings.defaultModel, 'agy/gemini-4-neon');
  assert.equal(herdr.settings.defaultThinking, 'high');
  assert.ok(herdr.personas.find(p => p.name === 'worker').packages.includes('@maxiaochao/pi-codex-edit'));
  assert.equal(herdr.personas.find(p => p.name === 'reviewer').model, 'openai-codex/gpt-6.3-astra');
  assert.equal(herdr.personas.find(p => p.name === 'explorer').model, 'claude-cage/claude-sonnet-5-6');
  const review = json('packages/herdr-subagents/docs/examples/review.json');
  assert.equal(validateRunParams(review), undefined);
  assert.ok(review.concurrency <= herdr.settings.maxConcurrency);
  for (const task of review.tasks) assert.equal(herdr.personas.find(p => p.name === task.agent).access, 'read');

  const goalDir = join(cwd, '.pi/goals/greet');
  mkdirSync(goalDir, { recursive: true });
  for (const name of ['check.sh', 'goal.md']) copyFileSync(`packages/goal/docs/examples/greet/${name}`, join(goalDir, name));
  const goal = parseGoalFile(read(join(goalDir, 'goal.md')));
  assert.deepEqual(readGoalConfig(), { judgeModel: goal.judgeModel, judgeThinking: goal.judgeThinking });
  const runtime = await ModelRuntime.create({
    authPath: join(agent, 'test-auth.json'), modelsPath: join(agent, 'models.json'), refreshOnCreate: false,
  });
  const judge = runtime.getModel(...goal.judgeModel.split('/'));
  assert.ok(judge, 'Example model is absent from the offline Pi catalog');
  assert.equal(judge.contextWindow, 512000);
  assert.equal(goal.check, 'bash "$GOAL_DIR/check.sh"');
  const check = () => spawnSync('bash', ['-c', goal.check], { cwd, env: { ...process.env, GOAL_DIR: goalDir }, encoding: 'utf8', timeout: 5000 });
  assert.equal(check().status, 1);
  writeFileSync(join(cwd, 'README.md'), 'Hello, world!\nHello, Blue Sky!\n');
  writeFileSync(join(cwd, 'greet.mjs'), 'console.log("Hello, world!");\n');
  assert.match(check().stdout, /Wrong named greeting/);
  writeFileSync(join(cwd, 'greet.mjs'), 'console.log(`Hello, ${process.argv[2] ?? "world"}!`);\n');
  assert.equal(check().status, 0);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`PASS ${docs.size} bilingual guide pages, public examples and isolated configuration checks`);
