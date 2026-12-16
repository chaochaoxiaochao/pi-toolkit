# Global Agent Notes

Issues are tracked in GitHub Issues; see `docs/agents/issue-tracker.md`. Use the five default triage labels from `docs/agents/triage-labels.md`. Domain language lives in `docs/agents/domain.md`. Rejected instruction-audit proposals live in `docs/agents/instruction-audit.md`.

本仓库是 `pi-toolkit` npm workspace 的源码与发布工程。

## 模块与目录

```text
pi-toolkit/
├── package.json                 # 主组合包；workspaces = packages/* + common/*
├── extensions/
│   ├── btw/                     # 主包独有侧聊实现与测试
│   ├── openai-cache-12h/        # 主包独有 OpenAI 12 小时缓存策略
│   ├── provider-instructions/   # 主包独有按模型家族请求期附加指令
│   └── user-message-box/        # 主包独有用户消息边框显示
├── packages/
│   ├── acp/                     # 可选 Antigravity ACP Provider
│   ├── claude-cage/             # 可选宿主 provider 与客机后台服务
│   ├── cache-export/            # @maxiaochao/pi-cache-export 权威源码
│   ├── codex-edit/              # @maxiaochao/pi-codex-edit 权威源码
│   ├── herdr-subagents/         # @maxiaochao/pi-herdr-subagents 权威源码
│   ├── openai-account-pool/     # @maxiaochao/pi-openai-account-pool 权威源码
│   ├── scheduler/               # @maxiaochao/pi-scheduler 权威源码
│   ├── background-tasks/        # @maxiaochao/pi-background-tasks 权威源码
│   └── worktree/                # @maxiaochao/pi-worktree：bin + completion + skill
├── common/
│   └── toolkit-core/            # 私有共享源码包；随根包/子包 tarball 内嵌，不独立发布
├── skills/                      # 主包独有的通用 skills
├── themes/nightowl.json
├── global/
│   ├── AGENTS.md                # 安装到 ~/.pi/agent/AGENTS.md 的权威源
│   └── providers/               # 安装到 ~/.pi/agent/providers/ 的分家族模型指南
├── scripts/release.sh           # 主包发布
├── scripts/release-package.sh   # 子包 + 主包同 commit 联动发布器
└── .github/workflows/
    └── publish.yml              # vX.Y.Z → 联动发布子包与主包
```

## 组织原则

- `packages/*` 是子包功能实现的单一源码；根 manifest 直接加载默认启用子包的路径，不设置 wrapper。`extensions/` 只放主包独有功能，例如 BTW、用户消息框、按模型家族指令与 OpenAI 12 小时缓存策略。
- `common/toolkit-core` 只放至少有两个真实调用方的稳定运行时机制。它不是 Pi package，不注册 Extension/Tool，不独立发布；公开包通过精确依赖和 `bundledDependencies` 内嵌，打包统一使用 `node scripts/pack-package.mjs`。
- 主包 tarball 直接包含默认启用子包的运行源码，不依赖 npm 上的子包版本，因此主包与子包可以独立发版。默认启用 cache-export、codex-edit、herdr-subagents、scheduler、background-tasks、worktree，并加载主包独有的 BTW、用户消息框、按模型家族指令与 OpenAI 12 小时缓存策略；ACP、Claude Cage 与 OpenAI Account Pool 不在根 tarball 或默认 loadout 中。
- 用户在完整工具包和已内嵌的独立子包之间二选一；同时安装可能重复注册 extension、skill 或 bin。ACP、Claude Cage 与 OpenAI Account Pool 是例外，三者都不内嵌，可以与完整工具包一起安装。
- BTW、用户消息框、按模型家族指令与 OpenAI 12 小时缓存策略保留在主包，不发布子包。
- 每个子包必须包含 `package.json`、`README.md`、`README.zh-CN.md`、`TESTING.md`、`CHANGELOG.md`、确定性测试，以及适合该包的加载或集成检查。
- 主包与每个子包 `package.json` 必须声明绝对 HTTPS 的 `homepage`、`pi.image` 与 `pi.video`（指向 `docs/demo.mp4`），README 不使用会在 `pi.dev` 404 或打开纯文本的相对 `.md` 链接。除 Herdr Subagents 外，每个子包包含真实 Pi TUI 或真实浏览器录制的 2x HiDPI `docs/screenshot.png`、High-Profile H.264 `docs/demo.mp4` 和 `docs/demo.gif`；Herdr Subagents 包含裁剪脱敏后的 `docs/screenshot.png`、`docs/demo.mp4` 和完整的 `docs/demo.webm`，README 通过 GitHub attachment URL 直接显示视频，不保留 GIF。执行 `node scripts/capture-package-media.mjs` 统一重生成媒体并进入 tarball。

## 子包新增、更新与下线规范

### 新增子包

1. **目录与清单**：在 `packages/<slug>/` 下提供 `package.json`、`README.md`、`README.zh-CN.md`、`TESTING.md`、`CHANGELOG.md`、确定性测试与 load-test。`package.json` 须配置精炼的 `description`、`keywords`（含 `pi-package`）、绝对 HTTPS 的 `homepage`、`pi.image`（`https://raw.githubusercontent.com/chaochaoxiaochao/pi-toolkit/main/...`）与 `pi.video`（`https://github.com/chaochaoxiaochao/pi-toolkit/raw/refs/heads/main/.../demo.mp4`），并在 `files` 中包含 `README.zh-CN.md` 与 `docs`。
2. **归属与注册**：明确归属为“主包默认内嵌”或“独立可选扩展”。内嵌包同步加入根 `package.json`（`files`、`pi.extensions`/`skills`/`bin`、`load-test`）；可选包不得进入根 tarball 或根 loadout。所有子包均须登记到根 `package.json` 的 `scripts.test`、`tests/package-layout.mjs`、本文件（目录、安装/更新/发布清单）及根 `README.md`/`README.zh-CN.md`。
3. **精炼双语文档**：`README.md` 与 `README.zh-CN.md` 顶部提供中英切换，开篇必须写清一句话 **Summary（做什么）** 与一两句话 **Why（为什么做）**；删除重复铺垫和啰嗦说明，所有 `.md` 链接必须用绝对 GitHub URL。偏架构或协议桥接的包（如 ACP、Claude Cage）须在 `scripts/media/diagrams.mjs` 绘制 `docs/architecture.png`，设为 `pi.image` 并作为视频开篇。
4. **高清真实媒体与画廊**：在 `scripts/media/scenarios.mjs` 注册真实 Pi PTY / Chrome 录制场景（2x HiDPI 截屏 + 1080p/HiDPI High-Profile H.264 `.mp4` + `.gif`，禁止手绘假卡片，禁止泄露凭据或私有工作区路径）；执行 `node scripts/capture-package-media.mjs <slug>`（影响主包概览时同时刷新 `toolkit`），并在 `docs/package-media-gallery.html` 新增对应卡片（含 Summary、Why、图片与视频）。
5. **验收**：执行 `node tests/package-layout.mjs`、`npm --prefix packages/<slug> test`、对应 load-test、`node scripts/pack-package.mjs ./packages/<slug> --dry-run`；涉及根清单或总览时同时跑根 `npm test`、`npm run load-test` 与根 `pack-package.mjs . --dry-run`。

### 更新现有子包

- **仅内部实现/缺陷修复（无可见交互、命令或架构变化）**：运行子包测试、load-test、受影响共享测试及 `node scripts/pack-package.mjs ./packages/<slug> --dry-run`，通过 `./scripts/release-package.sh` 联动发版。
- **涉及可见 UI、命令、配置、定位或架构变化**：
  1. 同步更新该包 `README.md`、`README.zh-CN.md`（保持精炼无啰嗦）、`package.json`（如 `description` 变化）、`docs/package-media-gallery.html`（Summary/Why）与根双语 README。
  2. 若 TUI、浏览器页面或架构有变，先更新 `scripts/media/scenarios.mjs`（架构图同步改 `scripts/media/diagrams.mjs`），运行 `node scripts/capture-package-media.mjs <slug>`（若根总览视频引用其截图再执行 `node scripts/media/scenarios.mjs toolkit`），打开 `docs/package-media-gallery.html` 目视确认清晰度与脱敏无误。
  3. 跑完子包与根包全量测试、load-test 及 `pack-package.mjs --dry-run` 后再提交与发布。

### 下线/删除子包

- 删除 `packages/<slug>/` 并清理 `package-lock.json`、根 `package.json`、本文件、根双语 README、`tests/package-layout.mjs`、`scripts/media/scenarios.mjs`、`scripts/capture-package-media.mjs` 及 `docs/package-media-gallery.html` 中的全部活动引用（历史 `CHANGELOG.md`、`docs/verification.md` 与历史 ADR 除外），再运行全量测试与所有剩余包的 `pack-package.mjs --dry-run`。

## 开发与验证

- 发布任何功能前，必须执行该功能及受影响共享模块的完整测试与验收；失败或未执行项均阻塞发布，不能只跑新增用例。
- 保留的测试必须接入明确的测试或发布入口。不再执行的测试，须确认其契约已退役或有效断言已有等效覆盖后删除，并同步清理入口与文档，不保留失修的旁路旧套件。
- 开发中发现测试失败必须定位并处理；“改动前也失败”不是跳过验收、删除有效断言或宣告通过的依据。测试迁移须逐类核对覆盖去向。
- 修改子包时先运行 `npm --prefix packages/<slug> test`，再运行其 README/TESTING 指定的 load test 和 `node scripts/pack-package.mjs ./packages/<slug> --dry-run`。
- 运行 `node scripts/capture-package-media.mjs` 后通过 `docs/package-media-gallery.html` 检查全部真实截图与动画；完整验收结果记录在 `docs/verification.md`。
- 修改根入口、主包独有 Extension、主题、全局指令、共享 Core 或组合清单时运行 `npm test`、`npm run load-test` 和 `node scripts/pack-package.mjs . --dry-run`。共享 Core 变更还必须运行 Background Tasks、Herdr Subagents 与真实 Herdr 验收。
- Codex Edit 必须加载 `packages/codex-edit/extensions/codex-edit.ts`；parser/matcher 改动必须覆盖重复 HTML/Markdown 区域、同路径多 update、多 hunk、多文件 patch，以及空 chunk、stale context 和冲突路径的安全失败。每个新生产问题先加入 `tests/comparison-cases.mjs`，且 native/released 两组对比都必须通过。`npm --prefix packages/codex-edit test` 必须从测试结果生成 `docs/test-report.md`，再转换为自包含 `docs/test-report.html`；提交和发版必须包含最新报告。冻结的 released baseline 保持不变。
- 修改 Herdr Subagents 的 Persona 资源装载时，验证父 Pi 资源目录、嵌套包归属、三类选择器优先级、历史续跑和整包附带资源；契约见子包 README 的 Parent resource loadouts。
- Herdr Subagents 必须运行全部确定性测试、加载 `packages/herdr-subagents/extensions/herdr-subagents.ts`，并在真实 Herdr 中验证只读并发批次和 tab 清理；媒体必须通过 `HERDR_MEDIA_WINDOW_ID=<window-id> node scripts/capture-package-media.mjs` 录制父 Pi 对话、逐一聚焦三个真实 Agent pane 和最终父会话结果，同时保留截图和完整 WebM 视频。
- OpenAI Account Pool 必须运行全部确定性测试，并通过 `npm --prefix packages/openai-account-pool run load-test` 加载 `packages/openai-account-pool/extensions/openai-account-pool.ts`（该子包不在主包默认 loadout 和根 load-test 中），并验证：只有结构化 `usage_limit_reached` 或明确授权失效才切账号、向外输出后不重放、auth.json 仍是凭据权威来源且主条目只存非秘密引用。测试夹具凭据只限隔离临时目录，仓库、媒体和 tarball 不得包含真实令牌或授权 callback URL。
- ACP 验收见 `packages/acp/TESTING.md`。原生工具只渲染，不交给 Pi 再执行。只允许两座单工具桥：Herdr 子会话的 `subagent_report`；主会话在 worktree Extension 通过 `worktree:acp-request` 响应时的 `enter_worktree`。不转发其他 Pi 工具；未响应时不挂桥、不报错。
- Claude Cage 验收见 `packages/claude-cage/TESTING.md`：临时安装与真实 Wired 验收均使用模拟模型，连接真实 Claude 账户需要另行确认。
- Scheduler 必须运行确定性 fake-clock 与 extension 集成测试、加载 `packages/scheduler/extensions/scheduler.ts`，并验证定时/手动触发统一使用 followUp、同一 schedule 最多积压一次、取消与 session shutdown 清理 timer；媒体展示真实核心状态机输出。
- Background Tasks 验收见 `packages/background-tasks/TESTING.md`：覆盖原生 Bash 双层输出对照、超时/进程树清理与真实 Pi TUI；主包默认内嵌并启用，根 load-test 验证完整组合包只注册一次；等待策略只放在 `background_task` 自身的 `promptGuidelines`，不写入 `global/AGENTS.md`，并验证 `list`/`output` 仅按当前决策需要调用。展示使用 Pi 内嵌 shell 计数、列表与详情，不注册 `/bg` 或调用 Herdr；修改 UI 时验证最底部状态行的计数点击（有/无 editor 状态）、面板打开时整块底栏隐藏及关闭恢复、键盘选择、停止与 session 清理。
- Cache Export 只表述服务商/Pi 报告的 usage；主请求与辅助调用分列，时间用 message timestamp/duration，不用落盘间隔冒充空闲。历史缓存参数只存非秘密白名单；缺证据写未知，不能用 Pi 推断校准服务端状态。
- Herdr 漏报补救只在子侧：before-settle 最多一次持久化提醒，重复漏报写未确认诊断；最终 Provider 错误写 `waiting_interaction` 并保留当前 attempt，用户在子 pane 发起新一轮后恢复 `working`。用户 Esc 跳过 before-settle，agent_settled 启动 `abortGraceSeconds`（默认 30）宽限计时；期间有新一轮或 session 关闭则取消计时，超时才写 `child_aborted` 未确认诊断。不唤醒模型，不新增父侧补报监控。
- Cache Export 的发布验收要求确定性测试通过，并在有 Chrome 的环境中跑浏览器 E2E；skip 不算发布验收通过。
- `packages/cache-export/src/tau-assets.ts` 来自 `huggingface/tau` 的 `session_usage.py`，只能重生成，不能手改。
- Worktree 包同时拥有 CLI、Extension、completion、postinstall 与 skill；CLI 是 Git 操作的唯一实现，Extension 的 command/tool 必须复用 `create --json`，不能只同步其中一层。
- User Message Box 只修改 Pi 原生 `UserMessageComponent` 的显示，不修改会话消息、模型上下文或输入编辑器。修改时验证 Markdown、窄宽终端、主题背景、`/reload` 原型恢复和真实 Chrome TUI。
- 扩展依赖 Pi 内置包时放 `peerDependencies`（`@earendil-works/pi-*`、`typebox`），不要安装实体副本。
- 不用 `.mjs` 写扩展入口；Pi `/reload` 对 `.ts/.js` 使用 jiti，Node 原生 `.mjs` 缓存不会刷新。

## Skill 与文档约束

- 用户可见行为变化必须同步检查根 `README.md`、本文件、根 `CHANGELOG.md`、相关子包 README/TESTING/CHANGELOG 和 manifest。
- `skills/herdr/SKILL.md` 只在同步上游稳定 tag 时整体替换；唯一允许的本地差异是 description 与 H1 中的名称小写化，来源见 NOTICE。
- `skills/tapd/` 由本仓库独立维护，不使用 `tapd skill init` 的生成结果覆盖；主文件保留工作流与跨版本契约，附件等分支细节放在 `references/`，主文件内嵌常用读写命令，低频功能、写操作参数和版本差异查运行时 `tapd --help` 及逐层子命令帮助。
- `web-browser` 改动后检查全部 `scripts/*.js` 语法、实际启动隔离浏览器并完成导航/求值，再检查 tarball。

## 全局与项目指令

| 文件 | 范围 | 安装方式 |
|---|---|---|
| `global/AGENTS.md` | 所有项目的个人行为准则 | 主包 postinstall 强制同步覆盖到 `~/.pi/agent/AGENTS.md`（尊重 `PI_CODING_AGENT_DIR`）；存在 `~/.gemini/config` 时登记到 AGY 的 `rules.json` |
| `global/providers/*.md` | 按模型家族（OpenAI / Anthropic / Google）请求期附加的补充指南 | 主包 postinstall 强制同步覆盖到 `~/.pi/agent/providers/`（尊重 `PI_CODING_AGENT_DIR`）；由 `provider-instructions` 按实际模型注入，且存在 `~/.gemini/config` 时将 `providers/google.md` 登记到 AGY 的 `rules.json` |
| 根 `AGENTS.md` | 本仓库开发与发布 | Pi 在仓库中自动发现 |

修改 `global/AGENTS.md` 或 `global/providers/*.md` 后可运行 `bash scripts/install.sh` 同步本机。

## 安装模型

完整安装：

```bash
pi install npm:@maxiaochao/pi-toolkit
```

完整工具包默认启用 cache-export、codex-edit、herdr-subagents、scheduler、background-tasks、worktree；要求 Pi 1.3.0 或更新版本。ACP、Claude Cage 和 OpenAI Account Pool 需单独安装。

按需单独安装：

```bash
pi install npm:@maxiaochao/pi-acp
pi install npm:@maxiaochao/pi-claude-cage
pi install npm:@maxiaochao/pi-cache-export
pi install npm:@maxiaochao/pi-codex-edit
pi install npm:@maxiaochao/pi-herdr-subagents
pi install npm:@maxiaochao/pi-openai-account-pool
pi install npm:@maxiaochao/pi-scheduler
pi install npm:@maxiaochao/pi-background-tasks
pi install npm:@maxiaochao/pi-worktree
```

## 发布

主包：

```bash
./scripts/release.sh <patch|minor|major> "<note>"
```

子包修改统一使用联动发布：

```bash
./scripts/release-package.sh <acp|claude-cage|cache-export|codex-edit|herdr-subagents|openai-account-pool|scheduler|background-tasks|worktree> <initial|patch|minor|major> "<note>" [主包 patch|minor|major]
```

- 主包 tag 为 `vX.Y.Z`，是唯一发布触发器；`.github/workflows/publish.yml` 从同一 commit 解析可选子包并依次发布子包和主包。子包 tag `<slug>-vX.Y.Z` 只记录版本，不单独触发 workflow。
- 本地发布脚本在版本与 CHANGELOG 更新后调用 `scripts/release-check.sh`，对最终待发布内容完成全部测试、加载检查和 tarball 检查；通过后才创建 commit 和 tag。
- 子包联动发布在同一个 commit 更新子包和主包的版本及 CHANGELOG，创建两个 tag，再通过 `git push --atomic` 一次推送；主包版本级别默认为 `patch`。
- 发布后运行 `npm run release:check -- vX.Y.Z`（省略 tag 时使用当前主包版本）；脚本等待对应 `publish.yml` 成功，校验远端 tag、主包及可选联动子包的 npm 精确版本、integrity 与 tag 快照的全部打包文件。需要已认证的 `gh` 和本地 tag；失败返回非零，不安装或发布。`--timeout 600 --interval 10` 控制共用等待时限和轮询间隔。
- CI 只校验 tag、版本和联动目标后发布，不重复运行测试。npm 发布是幂等的：workflow 重跑时跳过已存在的精确版本，再继续未完成的目标。一次联动发布只允许修改一个子包版本。
- 发布只通过根 tag 触发 CI；不要在本地执行 `npm publish`。
- 不要只发布子包 tag：完整工具包内嵌子包源码，必须由上述联动脚本同时发布新的主包版本；`pi update npm:@maxiaochao/pi-toolkit` 只会获取已发布的新根包。
- 所有包可共用 `NPM_TOKEN`，但版本和 tag 相互独立。

更新命令：

```bash
pi update --extensions                    # 更新所有已安装包
pi update npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-claude-cage
pi update npm:@maxiaochao/pi-cache-export
pi update npm:@maxiaochao/pi-codex-edit
pi update npm:@maxiaochao/pi-herdr-subagents
pi update npm:@maxiaochao/pi-openai-account-pool
pi update npm:@maxiaochao/pi-scheduler
pi update npm:@maxiaochao/pi-background-tasks
pi update npm:@maxiaochao/pi-worktree
```
