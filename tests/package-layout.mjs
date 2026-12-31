import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = JSON.parse(readFileSync("package.json", "utf8"));
const children = [
  ["acp", "@maxiaochao/pi-acp", "extensions/acp.ts", false],
  ["agy-account-pool", "@maxiaochao/pi-agy-account-pool", "extensions/agy-account-pool.ts", false],
  ["claude-cage", "@maxiaochao/pi-claude-cage", "extensions/claude-cage.ts", false],
  ["cache-export", "@maxiaochao/pi-cache-export", "extensions/cache-export.ts", true],
  ["codex-edit", "@maxiaochao/pi-codex-edit", "extensions/codex-edit.ts", true],
  ["herdr-subagents", "@maxiaochao/pi-herdr-subagents", "extensions/herdr-subagents.ts", true],
  ["openai-account-pool", "@maxiaochao/pi-openai-account-pool", "extensions/openai-account-pool.ts", false],
  ["pi-bot", "@maxiaochao/pi-bot", "extensions/pi-bot.ts", false],
  ["scheduler", "@maxiaochao/pi-scheduler", "extensions/scheduler.ts", true],
  ["goal", "@maxiaochao/pi-goal", "extensions/goal.ts", true],
  ["background-tasks", "@maxiaochao/pi-background-tasks", "extensions/background-tasks.ts", true],
  ["worktree", "@maxiaochao/pi-worktree", "extensions/worktree.ts", true],
];

assert.equal(root.scripts.test, "bash scripts/test.sh");
const suites = execFileSync("bash", ["-c", `
  npm() { echo "npm $*"; }
  node() { echo "node $*"; }
  source scripts/test.sh
`], { encoding: "utf8" });
assert.deepEqual(suites.trim().split("\n").sort(), [
  "node tests/agy-rules.mjs", "npm run test:root",
  ...children.map(([slug]) => `npm --prefix packages/${slug} test`),
].sort());

assert.deepEqual(root.workspaces, ["packages/*", "common/*"]);
const agentsGuide = readFileSync("AGENTS.md", "utf8");
for (const [, name] of children) {
  for (const command of ["install", "update"]) {
    assert.match(agentsGuide, new RegExp(`^pi ${command} npm:${name}$`, "m"), `AGENTS.md must list 'pi ${command} npm:${name}'`);
  }
}
const core = JSON.parse(readFileSync("common/toolkit-core/package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
assert.equal(core.name, "@maxiaochao/pi-toolkit-core");
assert.equal(core.private, true);
assert.equal(core.pi, undefined);
assert.equal(core.keywords?.includes("pi-package") ?? false, false);
assert.equal(Object.values(lock.packages).some((entry) => entry.peer === true), false, "package-lock must not install host peer packages");
assert.equal(lock.packages[""].version, root.version);
assert.equal(lock.packages["common/toolkit-core"].version, core.version);
for (const manifestPath of ["package.json", "packages/background-tasks/package.json", "packages/herdr-subagents/package.json", "packages/goal/package.json", "packages/pi-bot/package.json"]) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.dependencies["@maxiaochao/pi-toolkit-core"], core.version, `${manifestPath} core dependency mismatch`);
  assert.equal(manifest.bundledDependencies.includes("@maxiaochao/pi-toolkit-core"), true, `${manifestPath} must bundle core`);
}
const rawMainPrefix = "https://raw.githubusercontent.com/chaochaoxiaochao/pi-toolkit/main/";
const rawVideoPrefix = "https://github.com/chaochaoxiaochao/pi-toolkit/raw/refs/heads/main/";
function assertShowcaseMetadata(directory, manifest) {
  assert.equal(existsSync(join(directory, "README.zh-CN.md")), true, `${directory} missing README.zh-CN.md`);
  assert.equal(manifest.files.includes("README.zh-CN.md"), true, `${directory} must package README.zh-CN.md`);
  assert.match(manifest.homepage ?? "", /^https:\/\/github\.com\/chaochaoxiaochao\/pi-toolkit/, `${directory} missing GitHub homepage`);
  assert.match(manifest.pi?.image ?? "", /^https:\/\/raw\.githubusercontent\.com\/chaochaoxiaochao\/pi-toolkit\/main\/.+\.(png|jpg|jpeg|webp|gif)$/, `${directory} pi.image must be an absolute raw GitHub HTTPS URL`);
  const localImage = manifest.pi.image.slice(rawMainPrefix.length);
  assert.equal(existsSync(localImage), true, `${directory} pi.image target missing: ${localImage}`);
  assert.match(manifest.pi?.video ?? "", /^https:\/\/github\.com\/chaochaoxiaochao\/pi-toolkit\/raw\/refs\/heads\/main\/.+\.mp4$/, `${directory} pi.video must be an absolute raw GitHub MP4 URL`);
  const localVideo = manifest.pi.video.slice(rawVideoPrefix.length);
  assert.equal(existsSync(localVideo), true, `${directory} pi.video target missing: ${localVideo}`);
  const readme = readFileSync(join(directory, "README.md"), "utf8");
  assert.doesNotMatch(readme, /\]\((?!https?:\/\/|#)[^)]+\.md(?:#[^)]+)?\)/, `${directory}/README.md must not use relative .md links that break or open raw text on pi.dev`);
  return readme;
}

assertShowcaseMetadata(".", root);
assert.equal(root.files.includes("docs/screenshot.png"), true, "root must publish docs/screenshot.png");
assert.equal(root.files.includes("docs/demo.mp4"), true, "root must publish docs/demo.mp4");
assert.equal(root.files.includes("docs/demo.gif"), true, "root must publish docs/demo.gif");

for (const [slug, name, extension, bundled] of children) {
  const directory = join("packages", slug);
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  assert.equal(lock.packages[directory].version, manifest.version, `${slug} lockfile version mismatch`);
  const readme = assertShowcaseMetadata(directory, manifest);
  for (const file of ["TESTING.md", "CHANGELOG.md"]) {
    assert.equal(existsSync(join(directory, file)), true, `${slug} missing ${file}`);
  }
  const media = slug === "herdr-subagents"
    ? ["docs/screenshot.png", "docs/demo.webm", "docs/demo.mp4"]
    : ["docs/screenshot.png", "docs/demo.gif", "docs/demo.mp4"];
  if (slug === "acp" || slug === "claude-cage") media.push("docs/architecture.png");
  for (const file of media) {
    assert.equal(existsSync(join(directory, file)), true, `${slug} missing ${file}`);
  }
  assert.match(readme, /docs\/screenshot\.png/);
  if (slug === "herdr-subagents") {
    assert.equal(existsSync(join(directory, "docs/demo.gif")), false, "herdr-subagents must not ship docs/demo.gif");
    assert.match(readme, /github\.com\/user-attachments\/assets\/8ddf3ae6-a11a-492b-9cae-d9496ba65b67/);
    assert.match(readme, /docs\/demo\.webm/);
    assert.doesNotMatch(readme, /docs\/demo\.gif/);
  } else assert.match(readme, /docs\/demo\.gif/);
  assert.equal(manifest.name, name);
  assert.equal(manifest.repository.directory, directory);
  assert.equal(manifest.scripts?.test !== undefined, true, `${slug} missing test script`);
  assert.equal(manifest.files.includes("docs"), true, `${slug} does not publish docs media`);
  assert.deepEqual(manifest.pi.extensions, [`./${extension}`]);
  assert.equal(root.files.includes(directory), bundled, `${slug} root bundle state is incorrect`);
  if (!bundled) {
    assert.equal(root.pi.extensions.some((entry) => entry.includes(`${directory}/`)), false, `${slug} must not be configured by the toolkit`);
    assert.equal(root.scripts["load-test"].includes(directory), false, `${slug} must not be load-tested by the toolkit`);
  }
}

assert.deepEqual(root.pi.extensions, [
  "./extensions/openai-cache-12h/index.ts",
  "./extensions/provider-instructions/index.ts",
  "./packages/cache-export/extensions/cache-export.ts",
  "./extensions/btw/index.ts",
  "./extensions/user-message-box/index.ts",
  "./packages/codex-edit/extensions/codex-edit.ts",
  "./packages/herdr-subagents/extensions/herdr-subagents.ts",
  "./packages/scheduler/extensions/scheduler.ts",
  "./packages/goal/extensions/goal.ts",
  "./packages/background-tasks/extensions/background-tasks.ts",
  "./packages/worktree/extensions/worktree.ts",
]);
assert.equal(existsSync("extensions/openai-cache-12h/index.ts"), true);
assert.equal(existsSync("extensions/openai-cache-12h/tests/cache-policy.mjs"), true);
assert.equal(existsSync("extensions/provider-instructions/index.ts"), true);
assert.equal(existsSync("extensions/provider-instructions/tests/provider-instructions.mjs"), true);
assert.equal(root.files.includes("global/providers"), true);
for (const family of ["openai", "anthropic", "google"]) {
  assert.equal(existsSync(`global/providers/${family}.md`), true);
}
assert.equal(existsSync("extensions/user-message-box/index.ts"), true);
assert.equal(existsSync("extensions/user-message-box/tests/user-message-box.mjs"), true);
for (const script of ["test:root", "load-test", "load-test:root"]) {
  assert.match(root.scripts[script], /extensions\/openai-cache-12h/);
  assert.match(root.scripts[script], /extensions\/provider-instructions/);
}
execFileSync("bash", ["-n", "scripts/install.sh"]);
assert.equal(root.scripts["load-test"].includes("./packages/background-tasks/extensions/background-tasks.ts"), true);
assert.equal(root.peerDependencies["@earendil-works/pi-coding-agent"], ">=1.3.0");
assert.equal(root.pi.skills.includes("./packages/worktree/skills"), true);
assert.equal(root.bin["pi-worktree"], "packages/worktree/bin/pi-worktree");

// Any npm script invoking Pi directly must pass an explicit non-interactive mode;
// otherwise Pi enters the interactive TUI and hangs whenever stdin is a PTY.
function splitShellCommands(command) {
  const segments = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        current += ch + command[++i];
      } else {
        if (ch === quote) quote = null;
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === "\\" && i + 1 < command.length) {
      current += ch + command[++i];
    } else if ((ch === "&" && command[i + 1] === "&") || (ch === "|" && command[i + 1] === "|")) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i += 1;
    } else if (ch === ";" || ch === "|" || ch === "\n") {
      if (current.trim()) segments.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenizeShellSegment(segment) {
  const tokens = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        current += segment[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "\\" && i + 1 < segment.length) {
      current += segment[++i];
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function unwrapCommandTokens(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      i += 1;
    } else if (token === "env") {
      i += 1;
      while (i < tokens.length) {
        if (tokens[i] === "-u" || tokens[i] === "--unset") i += 2;
        else if (tokens[i] === "-i" || tokens[i].startsWith("--unset=") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i += 1;
        else break;
      }
    } else if (token === "exec" || token === "command") {
      i += 1;
    } else {
      break;
    }
  }
  return tokens.slice(i);
}

const piNonInteractiveSubcommands = new Set(["install", "remove", "uninstall", "update", "list", "auth", "mcp"]);
const piNonInteractiveFlags = new Set(["-p", "--print", "--export", "--list-models", "-h", "--help", "-v", "--version"]);
function isPiBinaryToken(token) {
  return token === "pi" || token.endsWith("/pi") || /^\$\{?PI(?:_TEST)?_BINARY(?::-[^}]+)?\}?$/.test(token);
}
function hasNonInteractivePiMode(args) {
  if (args.length > 0 && piNonInteractiveSubcommands.has(args[0])) return true;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") break;
    if (piNonInteractiveFlags.has(arg)) return true;
    if (arg === "--mode=rpc" || arg === "--mode=json") return true;
    if (arg === "--mode" && (args[i + 1] === "rpc" || args[i + 1] === "json")) return true;
  }
  return false;
}

const manifestPaths = [
  "package.json",
  ...readdirSync("packages")
    .map((slug) => join("packages", slug, "package.json"))
    .filter((manifestPath) => existsSync(manifestPath))
    .sort(),
];
const interactivePiViolations = [];
for (const manifestPath of manifestPaths) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const [scriptName, scriptBody] of Object.entries(manifest.scripts ?? {})) {
    for (const segment of splitShellCommands(scriptBody)) {
      const [binary, ...args] = unwrapCommandTokens(tokenizeShellSegment(segment));
      if (!binary || !isPiBinaryToken(binary)) continue;
      if (!hasNonInteractivePiMode(args)) {
        interactivePiViolations.push(
          `${manifestPath} scripts.${scriptName} invokes pi without a non-interactive mode (${segment}); pass -p/--print (or --mode rpc/json) so it does not enter the interactive TUI and hang under a PTY.`,
        );
      }
    }
  }
}
assert.deepEqual(interactivePiViolations, [], `\n${interactivePiViolations.join("\n")}`);

const antiSlopCommentsSkill = readFileSync("skills/anti-slop-comments/SKILL.md", "utf8");
assert.match(antiSlopCommentsSkill, /^name: anti-slop-comments$/m);
assert.match(antiSlopCommentsSkill, /^disable-model-invocation: true$/m);
assert.equal(existsSync("skills/anti-slop-comments/LICENSE"), true);

const architectureAuditSkill = readFileSync("skills/architecture-audit/SKILL.md", "utf8");
assert.match(architectureAuditSkill, /^name: architecture-audit$/m);
assert.match(architectureAuditSkill, /^disable-model-invocation: true$/m);
assert.match(architectureAuditSkill, /### Coupling/);
assert.match(architectureAuditSkill, /### SSOT/);
assert.match(architectureAuditSkill, /### Maintainability/);

const pruneRedundantLogicSkill = readFileSync("skills/prune-redundant-logic/SKILL.md", "utf8");
assert.match(pruneRedundantLogicSkill, /^name: prune-redundant-logic$/m);
assert.match(pruneRedundantLogicSkill, /^disable-model-invocation: true$/m);
assert.ok(pruneRedundantLogicSkill.includes("(references/cpp-examples.md)"));
assert.equal(existsSync("skills/prune-redundant-logic/references/cpp-examples.md"), true);

const pruneTestsSkill = readFileSync("skills/prune-tests/SKILL.md", "utf8");
assert.match(pruneTestsSkill, /^name: prune-tests$/m);
assert.match(pruneTestsSkill, /^disable-model-invocation: true$/m);
assert.match(pruneTestsSkill, /## 1\. Measure the baseline/);
assert.match(pruneTestsSkill, /## 2\. Hunt 30-day failures and pin _good tests_/);
assert.match(pruneTestsSkill, /## 3\. Triage remaining tests in parallel/);
assert.match(pruneTestsSkill, /## 4\. Prune, eliminate flakes, and fix CI bottlenecks/);

const reactGuardrailsSkill = readFileSync("skills/react-guardrails/SKILL.md", "utf8");
assert.match(reactGuardrailsSkill, /^name: react-guardrails$/m);
assert.match(reactGuardrailsSkill, /^disable-model-invocation: true$/m);
assert.equal(existsSync("skills/react-guardrails/references/rules.md"), true);
assert.equal(existsSync("skills/react-guardrails/references/legacy-and-speed.md"), true);

const setupRepoSkill = readFileSync("skills/setup-repo/SKILL.md", "utf8");
assert.match(setupRepoSkill, /^name: setup-repo$/m);
assert.match(setupRepoSkill, /^disable-model-invocation: true$/m);
for (const reference of ["references/verify.md", "references/full-setup.md"]) {
  assert.ok(setupRepoSkill.includes(`(${reference})`));
  assert.equal(existsSync(`skills/setup-repo/${reference}`), true);
}

const shiftLeftSkill = readFileSync("skills/shift-left/SKILL.md", "utf8");
assert.match(shiftLeftSkill, /^name: shift-left$/m);
assert.match(shiftLeftSkill, /^disable-model-invocation: true$/m);

const toolLatencyAuditSkill = readFileSync("skills/tool-latency-audit/SKILL.md", "utf8");
assert.match(toolLatencyAuditSkill, /^name: tool-latency-audit$/m);
assert.match(toolLatencyAuditSkill, /^disable-model-invocation: true$/m);
assert.equal(existsSync("skills/tool-latency-audit/scripts/tool-latency.mjs"), true);

const codeReviewSkill = readFileSync("skills/code-review/SKILL.md", "utf8");
assert.match(codeReviewSkill, /^name: code-review$/m);
assert.match(codeReviewSkill, /^disable-model-invocation: true$/m);
assert.match(codeReviewSkill, /## Correctness/);
assert.equal(existsSync("skills/code-review/LICENSE"), true);

const codebaseDesignSkill = readFileSync("skills/codebase-design/SKILL.md", "utf8");
assert.match(codebaseDesignSkill, /^name: codebase-design$/m);
assert.match(codebaseDesignSkill, /^disable-model-invocation: true$/m);
assert.doesNotMatch(codebaseDesignSkill, /Call the Skill tool|another skill needs/i);
assert.equal(existsSync("skills/codebase-design/LICENSE"), true);
for (const reference of ["references/deepening.md", "references/design-it-twice.md"]) {
  assert.ok(codebaseDesignSkill.includes(`(${reference})`));
  assert.equal(existsSync(`skills/codebase-design/${reference}`), true);
}

const instructionAuditSkill = readFileSync("skills/instruction-audit/SKILL.md", "utf8");
assert.match(instructionAuditSkill, /^name: instruction-audit$/m);
assert.match(instructionAuditSkill, /^disable-model-invocation: true$/m);
assert.match(instructionAuditSkill, /Over-broad skill triggers/);
const piWorktreeSkill = readFileSync("packages/worktree/skills/pi-worktree/SKILL.md", "utf8");
assert.match(piWorktreeSkill, /^name: pi-worktree$/m);
assert.match(piWorktreeSkill, /Skip this skill when calling the self-describing enter_worktree tool/);
// A fixed checklist: no upstream downloads, and rejected proposals stay recorded.
assert.doesNotMatch(instructionAuditSkill, /raw\.githubusercontent\.com/);
assert.match(instructionAuditSkill, /## Project decisions/);
assert.match(instructionAuditSkill, /docs\/agents\/instruction-audit\.md/);
// Recording a decision writes a file in the user's project, so it needs the user's consent.
assert.match(instructionAuditSkill, /only after the user agrees/);
// Project-specific decisions live in the project, not in the bundled skill.
assert.doesNotMatch(instructionAuditSkill, /#34|cache-renewal|herdr-subagents\.json/);
assert.match(readFileSync("docs/agents/instruction-audit.md", "utf8"), /^\| Topic \| Decision and reason \|$/m);
assert.equal(existsSync("skills/instruction-audit/scripts/skill-usage.mjs"), true);

// Pi treats allowed-tools as a pre-approved tool list; names must be Pi tools, not another harness's.
const piToolNames = new Set(["read", "bash", "edit", "write", "grep", "find", "ls", "powershell", "codemode"]);
const skillFiles = execFileSync("git", ["ls-files", "skills/*/SKILL.md", "packages/*/skills/*/SKILL.md"], { encoding: "utf8" }).trim().split("\n");
for (const file of skillFiles) {
  const declared = readFileSync(file, "utf8").match(/^allowed-tools:(.*)$/m)?.[1];
  if (declared === undefined) continue;
  for (const tool of declared.split(/[,\s]+/).filter(Boolean)) {
    assert.ok(piToolNames.has(tool), `${file} allowed-tools names '${tool}', which is not a Pi tool`);
  }
}

assert.equal(existsSync("skills/system"), false, "Antigravity ACP system skills must not be bundled (google-antigravity/antigravity-cli#1330)");

const tapdSkill = readFileSync("skills/tapd/SKILL.md", "utf8");
const tapdAttachmentReference = readFileSync("skills/tapd/references/attachment-download.md", "utf8");
const tapdDownloadURLExtractor = "skills/tapd/scripts/extract-download-url.mjs";
assert.match(tapdSkill, /^---\nname: tapd\ndescription: .+tapd CLI.+tapd\.cn.+时使用。\n---\n/);
assert.match(tapdSkill, /tapd --help/);
assert.match(tapdSkill, /tapd <group> --help/);
assert.match(tapdSkill, /tapd <group> <command> --help/);
for (const command of [
  "tapd url '<tapd-url>'",
  "tapd workspace info",
  "tapd workspace list",
  "tapd story show <id>",
  "tapd bug show <id>",
  "tapd task show <id>",
  "tapd wiki show <id>",
  "tapd comment list --entry-id=<id> --entry-type=<stories|bug|tasks|wiki>",
  "tapd change list --entity-id=<id> --type=<story|bug|task>",
  "tapd attachment list --entry-id=<id> --type=<story|bug|task>",
  "tapd attachment download --id=<attachment-id>",
  "tapd image get --image-path=<path>",
  "tapd relation bugs --story-id=<id>",
  "tapd bug related-stories --bug-id=<id>",
  "tapd source list --object-id=<id> --type=<story|bug|task>",
  "tapd workitem-type list",
  "tapd workflow status-map --system=<story|bug> --workitem-type-id=<id>",
  "tapd workflow transitions --system=<story|bug> --workitem-type-id=<id>",
  "tapd <story|bug|task|wiki> create ...",
  "tapd <story|bug|task|wiki> update <id> ...",
  "tapd comment add --entry-id=<id> --entry-type=<stories|bug|tasks|wiki> --description='<text>'",
]) assert.match(tapdSkill, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
assert.match(tapdSkill, /基础功能优先使用上表，不从完整命令树开始试错/);
assert.doesNotMatch(tapdSkill, /先用逐层 `--help`/);
assert.match(tapdSkill, /`tapd workspace list` 也不需要 workspace；`tapd workspace info` 和其他业务命令需要/);
assert.match(tapdSkill, /后续每条命令显式传 `--workspace-id=<id>`/);
assert.match(tapdSkill, /`attachment download` 和 `image get` 返回 JSON 下载描述/);
assert.match(tapdSkill, /不要用 `sed`、`grep` 或正则假设键的排版/);
assert.match(tapdSkill, /没有可用的图片读取或 OCR 能力时明确报告阻塞/);
assert.match(tapdSkill, /调查完成标准/);
assert.match(tapdSkill, /references\/attachment-download\.md/);
assert.doesNotMatch(tapdSkill, /## 命令参考|tapd testx case|tapd skill init/);
assert.match(tapdAttachmentReference, /scripts\/extract-download-url\.mjs/);
assert.match(tapdAttachmentReference, /set -euo pipefail/);
assert.match(tapdAttachmentReference, /curl --fail --location --retry 3/);
assert.match(tapdAttachmentReference, /--proto '=https' --proto-redir '=https'/);
assert.match(tapdAttachmentReference, /--output "\$PART" -- "\$URL"/);
assert.match(tapdAttachmentReference, /mv -- "\$PART" "\$OUTPUT"/);
assert.match(tapdAttachmentReference, /\[ -e "\$OUTPUT" \] \|\| \[ -e "\$PART" \]/);
assert.match(tapdAttachmentReference, /目标文件或 `.part` 已存在时必须在下载前失败/);
assert.match(tapdAttachmentReference, /附件大小未知或大于 50 MB 时，工具超时至少设为 600 秒/);
assert.match(tapdAttachmentReference, /timeout 仅表示本地执行被终止/);
assert.match(tapdAttachmentReference, /删除残留 `.part`，重新获取临时 URL后从头下载|删除残留 `.part`，重新获取临时 URL 后从头下载/);
assert.match(tapdAttachmentReference, /不要假设列表一定包含大小字段/);
assert.match(tapdAttachmentReference, /本流程不续传失败的 `.part`/);
assert.equal(
  execFileSync(process.execPath, [tapdDownloadURLExtractor], {
    input: '{"download_url":"https://example.test/file.zip"}',
    encoding: "utf8",
  }),
  "https://example.test/file.zip\n",
);
for (const input of [
  "{}",
  '{"download_url":null}',
  '{"download_url":"http://example.test/file.zip"}',
  '{"download_url":"https://"}',
  '{"download_url":"https://user:password@example.test/file.zip"}',
  '{"download_url":"https://example.test/file.zip\\n"}',
]) {
  assert.throws(() => execFileSync(process.execPath, [tapdDownloadURLExtractor], { input, stdio: "pipe" }));
}

const releaseScript = readFileSync("scripts/release-package.sh", "utf8");
execFileSync("bash", ["-n", "scripts/release-package.sh"]);
assert.match(releaseScript, /git commit -m "release \$\{CHILD_SUMMARY\} and toolkit v\$\{ROOT_VERSION\}"/);
assert.match(releaseScript, /\.\/scripts\/release-check\.sh "\$\{SLUGS\[@\]\}"/);
assert.ok(releaseScript.indexOf("npm version") < releaseScript.indexOf('./scripts/release-check.sh "${SLUGS[@]}"'), "child release checks must exercise final versions");
assert.match(releaseScript, /trap rollback_release_metadata ERR/);
assert.match(releaseScript, /npm version "\$level" --workspace "packages\/\$slug" --no-git-tag-version --ignore-scripts --legacy-peer-deps/);
assert.match(releaseScript, /METADATA_FILES=\(package\.json package-lock\.json CHANGELOG\.md\)/);
assert.match(releaseScript, /git restore -- "\$\{METADATA_FILES\[@\]\}"/);
assert.match(releaseScript, /git add "\$\{METADATA_FILES\[@\]\}"/);
assert.match(releaseScript, /release checks changed unexpected file/);
assert.match(releaseScript, /update-release-changelog\.mjs/);
assert.match(releaseScript, /CHANGELOG\.md "\$ROOT_VERSION" "\$CHILD_SUMMARY: \$NOTE"/, "the root release note must not claim every child is bundled");
for (const badArgs of [
  ["", "patch"],
  ["worktree,", "patch"],
  ["worktree,worktree", "patch"],
  ["worktree:invalid", "patch"],
  ["nonexistent-pkg", "patch"],
]) {
  const rejected = spawnSync("bash", ["scripts/release-package.sh", ...badArgs], { encoding: "utf8", timeout: 3000 });
  assert.notEqual(rejected.status, 0, `release-package.sh must reject ${JSON.stringify(badArgs)}`);
}
const rootReleaseScript = readFileSync("scripts/release.sh", "utf8");
const releaseCheckScript = readFileSync("scripts/release-check.sh", "utf8");
const publishIfNeededScript = readFileSync("scripts/publish-if-needed.sh", "utf8");
const publishWorkflow = readFileSync(".github/workflows/publish.yml", "utf8");
for (const script of ["scripts/release.sh", "scripts/release-check.sh", "scripts/publish-if-needed.sh"]) execFileSync("bash", ["-n", script]);
assert.match(rootReleaseScript, /\.\/scripts\/release-check\.sh/);
assert.ok(rootReleaseScript.indexOf("npm version") < rootReleaseScript.indexOf("./scripts/release-check.sh"), "root release checks must exercise the final version");
assert.match(rootReleaseScript, /trap rollback_release_metadata ERR/);
assert.match(rootReleaseScript, /git restore -- package\.json package-lock\.json CHANGELOG\.md/);
assert.match(rootReleaseScript, /git add package\.json package-lock\.json CHANGELOG\.md/);
for (const [script, expectedPushes] of [
  [rootReleaseScript, ["push --atomic origin main v1.2.3"]],
  [releaseScript, ["push --atomic origin main demo-v0.1.0 second-v0.2.0", "push origin v1.2.3"]],
]) {
  const afterPush = script.slice(script.indexOf("git push --atomic"));
  for (const status of [0, 7]) {
    const result = spawnSync("bash", ["-euc", `
      VERSION=1.2.3 ROOT_TAG=v1.2.3 CHILD_TAGS=(demo-v0.1.0 second-v0.2.0)
      git() { echo "$*"; }
      npm() { echo "Verified $*"; return ${status}; }
      trap 'exit 99' ERR
      ${afterPush}
    `], { encoding: "utf8", timeout: 3000 });
    assert.equal(result.status, status, "verification must propagate its exit code without rolling back a pushed tag");
    assert.deepEqual(result.stdout.match(/^(push .*|Verified .*)$/gm), [...expectedPushes, "Verified run release:check -- v1.2.3"]);
    assert.match(result.stdout, /Retry only: npm run release:check -- v1\.2\.3/);
  }
}
assert.equal(root.scripts["release:check"], "node scripts/post-release-check.mjs");
assert.match(root.scripts["test:root"], /node tests\/post-release-check\.mjs/);
assert.match(rootReleaseScript, /release checks changed unexpected file/);
assert.match(releaseCheckScript, /npm run test:root/);
assert.match(releaseCheckScript, /npm run load-test:root/);
assert.match(releaseCheckScript, /run npm --prefix "\$PACKAGE_DIR" test/);
assert.match(releaseCheckScript, /has_package_script "\$PACKAGE_DIR" load-test/);
assert.match(releaseCheckScript, /run node scripts\/pack-package\.mjs "\.\/\$PACKAGE_DIR" --dry-run/);
assert.match(releaseCheckScript, /npm --prefix packages\/herdr-subagents run test:real-herdr/);
assert.match(releaseCheckScript, /if has_slug herdr-subagents \|\| \[\[ "\$CORE_CHANGED" == 1 \]\]/);
assert.match(releaseCheckScript, /git diff --quiet "\$BASE_TAG" -- packages\/herdr-subagents/);
assert.match(releaseCheckScript, /node scripts\/pack-package\.mjs \. --dry-run/);
assert.match(publishIfNeededScript, /npm view "\$NAME@\$VERSION" version/);
assert.match(publishIfNeededScript, /npm publish/);
assert.match(publishIfNeededScript, /scripts\/pack-package\.mjs/);
assert.match(publishWorkflow, /tags:\s*\n\s*- "v\*"/);
assert.doesNotMatch(publishWorkflow, /npm test|npm run load-test|release-check\.sh|Install test runtime/);
assert.match(publishWorkflow, /\.\/scripts\/publish-if-needed\.sh "\$PACKAGE_DIR"/);
assert.match(publishWorkflow, /\.\/scripts\/publish-if-needed\.sh \./);
const releaseTestDirectory = mkdtempSync(join(tmpdir(), "release-changelog-"));
try {
  const changelog = join(releaseTestDirectory, "CHANGELOG.md");
  writeFileSync(changelog, "## Unreleased\n\n- existing change\n\n## 2026-01-01 - v1.0.0\n\n- old release\n");
  execFileSync(process.execPath, ["scripts/update-release-changelog.mjs", changelog, "1.0.1", "release note", "2026-10-08"]);
  assert.equal(
    readFileSync(changelog, "utf8"),
    "## 2026-10-08 - v1.0.1\n\n- release note\n- existing change\n\n## 2026-01-01 - v1.0.0\n\n- old release\n",
  );
  const titledChangelog = join(releaseTestDirectory, "TITLED_CHANGELOG.md");
  writeFileSync(titledChangelog, "# Changelog\n\n## Unreleased\n\n- child change\n\n## 2026-01-01 - v1.0.0\n\n- old release\n");
  execFileSync(process.execPath, ["scripts/update-release-changelog.mjs", titledChangelog, "1.1.0", "child release", "2026-10-09"]);
  assert.equal(
    readFileSync(titledChangelog, "utf8"),
    "# Changelog\n\n## 2026-10-09 - v1.1.0\n\n- child release\n- child change\n\n## 2026-01-01 - v1.0.0\n\n- old release\n",
  );
  const releasedChangelog = join(releaseTestDirectory, "RELEASED_CHANGELOG.md");
  writeFileSync(releasedChangelog, "## 2026-01-01 - v1.0.0\n\n- old release\n");
  execFileSync(process.execPath, ["scripts/update-release-changelog.mjs", releasedChangelog, "1.0.1", "release note", "2026-10-10"]);
  assert.equal(
    readFileSync(releasedChangelog, "utf8"),
    "## 2026-10-10 - v1.0.1\n\n- release note\n\n## 2026-01-01 - v1.0.0\n\n- old release\n",
  );
  const titledReleasedChangelog = join(releaseTestDirectory, "TITLED_RELEASED_CHANGELOG.md");
  writeFileSync(titledReleasedChangelog, "# Changelog\n\n## 2026-01-01 - v1.0.0\n\n- old release\n");
  execFileSync(process.execPath, ["scripts/update-release-changelog.mjs", titledReleasedChangelog, "1.1.0", "child release", "2026-10-11"]);
  assert.equal(
    readFileSync(titledReleasedChangelog, "utf8"),
    "# Changelog\n\n## 2026-10-11 - v1.1.0\n\n- child release\n\n## 2026-01-01 - v1.0.0\n\n- old release\n",
  );
} finally {
  rmSync(releaseTestDirectory, { recursive: true, force: true });
}
console.log("Package layout tests passed");
