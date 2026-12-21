# pi-toolkit

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

[pi.dev 商店页](https://pi.dev/packages/@maxiaochao/pi-toolkit) · [npm](https://www.npmjs.com/package/@maxiaochao/pi-toolkit) · [更新日志](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/CHANGELOG.md)

给 [Pi](https://pi.dev) 增加后台任务、独立验收、分屏协作和 Git 工作树等能力。可以[全量安装](#全量安装)，也可以[只装需要的功能](#按需安装)。[三个外部集成](#独立选装)始终单独安装。

## 全量安装

需要 **Pi 1.3.0 或更新版本**。一条命令安装下方的 [7 个子包](#按需安装)、[常用技能](#常用技能)，以及这些主包独有的功能：

- `/btw`：不打断主任务，另开只读侧聊。外部 ACP Agent 不支持此功能。
- Night Owl 主题和用户消息边框，方便在长对话里找到自己的提问。
- 跨项目生效的全局指令，以及按模型家族加载的补充指南。
- 可选的 OpenAI GPT-6 请求 12 小时提示缓存。

> **先备份自己的指令。** 全量安装和更新都会覆盖 `~/.pi/agent/AGENTS.md` 及 `~/.pi/agent/providers/` 下与工具包同名的文件。如果想自己维护这些文件，建议按需安装。

```bash
pi install npm:@maxiaochao/pi-toolkit
```

已装主包？用 `pi config` 开关扩展、技能或主题。**不要再单装下方 7 个子包**，否则 Pi 会重复注册。

<details>
<summary>展开查看全量安装会改动的文件</summary>

| 目标路径 | 自动初始化内容 |
|---|---|
| `~/.pi/agent/AGENTS.md` | 同步内置全局行为准则（`global/AGENTS.md`，更新时强制覆盖同步） |
| `~/.pi/agent/providers/*.md` | 同步按模型家族划分的补充指南（`openai.md`、`anthropic.md`、`google.md`），按单次请求注入（更新时强制覆盖同步） |
| `~/.pi/agent/settings.json` | 仅在尚未设置主题时写入 `"theme": "nightowl"` |
| `~/.local/bin/pi-worktree` | 安装 `pi-worktree` CLI 及 bash 自动补全 |
| `~/.gemini/config/rules.json` | 若存在 `~/.gemini/config`，自动将 `~/.pi/agent/AGENTS.md` 与 `~/.pi/agent/providers/google.md` 登记为 AGY 全局规则 |

</details>

## 按需安装

全量安装已包含以下 7 个子包。只需要其中几项时，跳过主包，分别执行对应的安装命令即可。点击功能名查看用法和配置。

| 功能与文档 | 用途与入口 | 单独安装命令 |
|---|---|---|
| [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md) | 用 `/goal <任务>` 明确验收标准，运行检查并独立评审。 | `pi install npm:@maxiaochao/pi-goal` |
| [Background Tasks](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md) | 让构建或测试在后台运行，按 `Alt+J` 查看输出或停止任务。 | `pi install npm:@maxiaochao/pi-background-tasks` |
| [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) | 在 Herdr 分屏中串行或并行运行子 Agent。需安装 Herdr，入口为 `/herdr-subagents`。 | `pi install npm:@maxiaochao/pi-herdr-subagents` |
| [Worktree](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md) | 用 `/worktree start <名称>` 切到独立 Git 工作树，保留会话上下文。含 CLI 和技能。 | `pi install npm:@maxiaochao/pi-worktree` |
| [Scheduler](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.zh-CN.md) | 用 `/schedule` 在当前会话中定时重复提醒，退出后清除。 | `pi install npm:@maxiaochao/pi-scheduler` |
| [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md) | 为匹配的模型启用带预检的 `apply_patch`，其他模型继续用 `edit`。 | `pi install npm:@maxiaochao/pi-codex-edit` |
| [Cache Export](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md) | 用 `/cache_export --open` 打开离线 HTML 报告，排查缓存未命中原因。 | `pi install npm:@maxiaochao/pi-cache-export` |

## 独立选装

以下 3 个包**不包含在全量安装中**，可以独立使用，也可以与主包或上面的子包搭配。

| 功能与文档 | 用途与入口 | 单独安装命令 |
|---|---|---|
| [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) | 在 Pi 中运行已登录的 `agy`。需 Pi 1.10+ 和 Node.js 22.19+。会传入 `--dangerously-skip-permissions`，**仅限可信工作区**。 | `pi install npm:@maxiaochao/pi-acp` |
| [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md) | 在 Linux Cage 虚拟机中运行 Claude Code，工具在宿主机执行。需 Pi 1.6+ 和 Node.js 22.19+，安装前请查看虚拟机配置说明。 | `pi install npm:@maxiaochao/pi-claude-cage` |
| [OpenAI Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md) | 用 `/codex_pool` 添加多个 ChatGPT Plus/Pro 账号，在配额用尽或授权失效时自动切换。 | `pi install npm:@maxiaochao/pi-openai-account-pool` |

## 更新与切换安装方式

只更新你安装的包，更新后重启 Pi。单装时把示例中的包名换成你实际安装的包名。

```bash
# 更新主包及内嵌的 7 个子包
pi update npm:@maxiaochao/pi-toolkit

# 单独更新示例：Goal
pi update npm:@maxiaochao/pi-goal
```

从单装改为全量安装时，先用 `pi list` 查看已安装的包，再移除与主包重复的子包。例如，单装过 Goal 就执行 `pi remove npm:@maxiaochao/pi-goal`。独立选装的 3 个包不用移除。

## 在 Pi 中试用

安装对应功能后，在 Pi 中输入以下命令。最后一条需要在 Herdr 会话中使用。

```text
/btw 这个函数在什么条件下返回 null？       # 复用主会话 Prompt Cache 的只读侧聊
/goal 给登录表单补测试                     # 先确认验收标准，再启动任务
/worktree start feat-login                 # 保留上下文切换 worktree，仅用原模型自动续跑
/cache_export --open                       # 导出并打开离线 HTML 缓存命中率看板
/schedule add 5m 检查 CI 构建状态           # 会话级定时跟进（退出自动清理）
/herdr-subagents agents                    # 查看 Herdr 中可用的 Persona
```

- **后台 Shell：** 点击最底栏 `1 shell` 计数或按 `Alt+J` 打开面板查看实时输出与日志（按 `x` 终止任务）。
- **Codex 编辑路由：** 切换到 Codex 模型（`gpt-5.6-*`）时，左下角状态自动由 `editor: edit` 切为 `editor: apply_patch`。

![pi-toolkit 全家桶总览](docs/screenshot.png)

<details>
<summary>查看 5 章节总览演示（GIF）</summary>

![pi-toolkit 5 章节总览演示](docs/demo.gif)

</details>

## 常用配置

- **开启 OpenAI 12h Prompt Cache（主包内置）：** 启动时设置 `PI_CACHE_RETENTION=long`，自动将 `openai`（`openai-responses`）GPT-6 请求的缓存 TTL 从 `30m` 升至 `12h`（不影响 `openai-codex` 与其他模型；同时为 `pi-claude-cage` 自适应思考模型开启 1h 缓存保活）：
  ```bash
  PI_CACHE_RETENTION=long pi
  ```
- **Codex Edit 模型匹配规则**（`~/.pi/agent/codex-edit.json`，修改后执行 `/reload`）：
  ```json
  {
    "enabled": true,
    "models": ["gpt-5.6-*"]
  }
  ```
- **Herdr Subagents 并发与 Persona**（全局 `~/.pi/agent/herdr-subagents.json` 或项目 `.pi/herdr-subagents.json`，自定义 Persona Markdown 放在 `herdr-subagents/agents/<name>.md`）：
  ```json
  {
    "defaultConcurrency": 2,
    "maxConcurrency": 4,
    "personas": {
      "worker": { "extensions": ["@maxiaochao/pi-codex-edit:codex-edit"] }
    }
  }
  ```

- **可选扩展配置入口：** `pi-claude-cage` 使用 `~/.pi/agent/claude-cage.json`（见[配置文档](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md)）；`pi-openai-account-pool` 通过 `/codex_pool` 管理账号池（见[使用文档](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md)）；`pi-acp` 可选 `~/.pi/agent/acp.json`（见[配置文档](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md)）。

## 常用技能

| 技能 | 用途 |
|---|---|
| [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md) | 执行 [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) 注释规范 |
| [`architecture-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/architecture-audit/SKILL.md) | 按功能只读排查耦合、SSOT 违反与可维护性债务 |
| [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md) | 按正确性 / 规范 / 需求三维度审查 diff |
| [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md) | 审计 Agent 指令中的过时事实与矛盾规则 |
| [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md) | 合并重复逻辑，删除无用代码，用不变式消除冗余防御 |
| [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md) | 通过 CDP 启动并自动化隔离 Chrome/Chromium 会话 |
| [`android-ui`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/android-ui/SKILL.md) | 通过 adb 以文字读取 Android 屏幕并给出点击坐标，必要时回退截图 |
| [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) | 控制 Herdr 工作区、标签页、分屏与 Agent |
| [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md) | 查询与操作 TAPD 需求、缺陷与附件 |
| [`pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/skills/pi-worktree/SKILL.md) | 创建、进入和清理 Git 工作树（单装 Worktree 也包含此技能） |

## 开发与许可

工作区规范、测试套件、媒体录制与发版流程见 [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md)。基于 [MIT License](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/LICENSE) 开源。
