# pi-toolkit

Issue 在 GitHub Issues（`docs/agents/issue-tracker.md`，标签见 `docs/agents/triage-labels.md`）。术语见 `GLOSSARY.md` 和 `docs/adr/`。已否决的 instruction-audit 提案见 `docs/agents/instruction-audit.md`。

## 检查

```bash
bash scripts/check.sh
```

它在 fresh clone 上安装依赖，运行 `npm test`、`tests/acceptance/` 下的验收测试和根包打包试运行。通过才算完成。改子包时另跑 `npm --prefix packages/<slug> run load-test` 和 `node scripts/pack-package.mjs ./packages/<slug> --dry-run`，因为 `check.sh` 不把扩展加载进 Pi。`verify` skill 说明怎样从 fresh clone 在 Pi 里真正运行改动。

测试失败就是要定位的缺陷，改动前就失败也一样。只有契约已退役或断言已有等效覆盖时才删测试，并同时从运行它的 `package.json` 脚本里移除。

## 包结构

- `packages/<slug>/` 是子包的唯一源码。根 manifest 直接加载内嵌子包的路径，所以根 tarball 不依赖已发布的子包版本。
- 默认内嵌：cache-export、codex-edit、herdr-subagents、scheduler、goal、background-tasks、worktree。ACP、AGY Account Pool、Claude Cage、OpenAI Account Pool、Pi Bot 单独安装，不进根 tarball 和 `load-test`；内嵌子包与完整工具包同时安装会重复注册。`tests/package-layout.mjs` 强制检查这些。
- `extensions/` 只放主包独有功能（BTW、用户消息框、按模型家族指令、OpenAI 12 小时缓存），不拆成子包。
- `common/toolkit-core` 只放至少有两个真实调用方的运行时代码。它通过 `bundledDependencies` 内嵌、不单独发布，所以打包用 `node scripts/pack-package.mjs`，不用 `npm pack`。
- Pi 内置包（`@earendil-works/pi-*`、`typebox`）放 `peerDependencies`，由宿主 Pi 提供；装第二份会过期。这也是 `check.sh` 用 `--legacy-peer-deps` 安装的原因。
- 扩展入口用 `.ts` 或 `.js`，不用 `.mjs`：`/reload` 通过 jiti 刷新前两者，Node 会缓存 `.mjs`。

## 修改包

- 每个子包的 `TESTING.md` 是它的验收契约。改之前先读，并跑它列出的检查；跳过的检查不算通过。
- 用户可见的变化（UI、命令、配置、架构）还要同步该包的双语 README、`CHANGELOG.md`、根双语 README 和 `docs/package-media-gallery.html`。TUI 或页面有变时，更新 `scripts/media/scenarios.mjs` 并重跑 `node scripts/capture-package-media.mjs <slug>`：媒体必须是真实 Pi 或 Chrome 录制，不手绘，不露凭据或私有路径。
- 新增或删除子包要改根 `package.json`（`files`、`pi.*`、`test`、`load-test`）、`tests/package-layout.mjs`、下方安装/更新清单、根双语 README、媒体脚本和画廊。漏改大多会让 `tests/package-layout.mjs` 失败。新包的 README 开篇写一句 Summary（做什么）和一两句 Why（为什么做），因为 `pi.dev` 和画廊卡片直接展示这两句。
- Codex Edit：每个新生产问题先加入 `packages/codex-edit/tests/comparison-cases.mjs`。重新生成的 `docs/test-report.md` 和 `.html` 与改动一起提交。冻结的 released baseline 不动。
- 生成或上游文件不手改：`packages/cache-export/src/tau-assets.ts`（只能重生成）、`skills/herdr/SKILL.md`（只从上游稳定 tag 整体替换，见其 NOTICE）。`skills/tapd/` 由本仓库维护，不用 `tapd skill init` 的结果覆盖。
- Worktree 的 CLI 是 Git 操作的唯一实现，扩展的 command 和 tool 调用 `create --json`。改 CLI，不在扩展里复制一份。
- 共享 Core 的改动还要跑 Background Tasks、Herdr Subagents 测试和真实 Herdr 冒烟（`npm --prefix packages/herdr-subagents run test:real-herdr`）。
- Pi Bot 会启动真实的 Pi 和 Herdr。端到端测试只用临时 `HOME`，并且一定要限制内存和进程数，写法见 `packages/pi-bot/TESTING.md`。
- 没有 `TESTING.md` 的部分：用户消息框只改 `UserMessageComponent` 的显示，不改会话消息、模型上下文或编辑器，改后在真实 Chrome TUI 里看 Markdown、窄终端、主题背景和 `/reload`；`web-browser` 改后检查全部 `scripts/*.js` 语法，并真正启动隔离浏览器完成一次导航和求值；`android-ui` 的 `npm test` 用假 adb，改后还要在一台 USB 连接的真机上只读跑一次 `snapshot.js`（不点击）。

## 全局指令

根包 `postinstall` 会用 `global/AGENTS.md` 和 `global/providers/*.md` 覆盖用户的 `~/.pi/agent/`。这里的改动会影响所有用户的所有项目，只写通用内容。`bash scripts/install.sh` 同步本机。

## 发布

在 `main` 上执行：

```bash
./scripts/release.sh <patch|minor|major> "<note>"
./scripts/release-package.sh <slug[,slug...]> <initial|patch|minor|major> "<note>" [主包 patch|minor|major]
# 多包混合版本级别示例：./scripts/release-package.sh herdr-subagents:minor,worktree:patch patch "<note>" patch
```

- CI 不跑测试，只在打 tag 后发布。所以每次 push 前先在本地跑 `bash scripts/check.sh`，通过再推。
- 根 tag `vX.Y.Z` 是手动发布的触发器。`publish.yml` 从该 commit 发布改动的子包和主包，不跑测试，所以发布脚本在打 tag 前运行 `scripts/release-check.sh`。例外：独立子包 `claude-cage` 的上游同步 workflow（`.github/workflows/claude-cage-upstream.yml`）在确定性检查通过并合并后，会自动发布单独的 `@maxiaochao/pi-claude-cage` patch 版本并打 `claude-cage-vX.Y.Z` tag（不升主包）。
- 子包发布总在同一个 commit 里带上新的主包版本，因为主包内嵌子包源码，而 `pi update` 只取主包。支持一次协同发布一个或多个子包（逗号分隔，可按 `slug:level` 分别指定版本级别）。
- 不在本地 `npm publish`。已发布的版本号不能重用。
- 发版脚本推送后自动等待 workflow 并比对 npm 与 tag，以退出码判断结果。推送成功后若校验失败或中断，只重跑 `npm run release:check -- vX.Y.Z`，不要重新发版。

## 安装与更新

完整工具包（Pi 1.3.0 或更新）：

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit
```

单独安装（`tests/package-layout.mjs` 检查这份清单）：

```bash
pi install npm:@maxiaochao/pi-acp
pi install npm:@maxiaochao/pi-agy-account-pool
pi install npm:@maxiaochao/pi-claude-cage
pi install npm:@maxiaochao/pi-cache-export
pi install npm:@maxiaochao/pi-codex-edit
pi install npm:@maxiaochao/pi-herdr-subagents
pi install npm:@maxiaochao/pi-openai-account-pool
pi install npm:@maxiaochao/pi-bot
pi install npm:@maxiaochao/pi-scheduler
pi install npm:@maxiaochao/pi-goal
pi install npm:@maxiaochao/pi-background-tasks
pi install npm:@maxiaochao/pi-worktree
pi update npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-agy-account-pool
pi update npm:@maxiaochao/pi-claude-cage
pi update npm:@maxiaochao/pi-cache-export
pi update npm:@maxiaochao/pi-codex-edit
pi update npm:@maxiaochao/pi-herdr-subagents
pi update npm:@maxiaochao/pi-openai-account-pool
pi update npm:@maxiaochao/pi-bot
pi update npm:@maxiaochao/pi-scheduler
pi update npm:@maxiaochao/pi-goal
pi update npm:@maxiaochao/pi-background-tasks
pi update npm:@maxiaochao/pi-worktree
```
