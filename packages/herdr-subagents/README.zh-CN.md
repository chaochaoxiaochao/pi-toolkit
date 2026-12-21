# Herdr Subagents

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-herdr-subagents)](https://www.npmjs.com/package/@maxiaochao/pi-herdr-subagents)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/package.json)

用可见、可点击、可随时接管的 [Herdr](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) 终端分屏运行串行或并行 Pi 子 Agent，支持 Persona 预设、Fleet 面板与结构化汇报。

**为什么做：** 传统无头子 Agent 是黑盒——卡住看不见、出错接管不了；基于 Herdr 的实终端分屏让每个子 Agent 全程透明、可交互，同时只向主会话汇报一份精简结论。

![Herdr Subagents 并行运行 3 个真实交互式 Pi 子 Agent 分屏](docs/screenshot.png)

## 演示

https://github.com/user-attachments/assets/8ddf3ae6-a11a-492b-9cae-d9496ba65b67

完整发布录屏同步打包于 [`docs/demo.webm`](docs/demo.webm)。

## 安装与更新

需在 **Herdr 工作区** 中运行 Pi。已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装：

```bash
pi install npm:@maxiaochao/pi-herdr-subagents
pi update npm:@maxiaochao/pi-herdr-subagents
```

## 执行模型与交互

- **显式 Persona：** 每个任务必须指定 `agent`（`explorer`、`reviewer`、`worker` 或自定义 Persona）。含写权限任务串行前台运行（`concurrency: 1`）；只读批次支持并发与 `background: true`（空闲等待期由 Toolkit Core 保活 Prompt Cache，详见 [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md)）。
- **分屏跳转与清理：** 在 Pi 1.4+ 全屏模式下直接点击 Fleet 任务行（或 `/herdr-subagents focus <n>`）切到子分屏；在子分屏按 `Alt+P` 或 `/parent` 返回主会话。未聚焦的已完成标签页自动关闭。
- **结构化上报与兜底：** 子 Agent 通过 `subagent_report` 落盘到 `.pi/herdr-subagents/runs/<run-id>/`。漏报最多提醒一次，再次漏报标记未确认 `missing_report`；最终 Provider 报错进入 `waiting_interaction` 等用户在子分屏修复后继续；用户按 `Esc` 经 `abortGraceSeconds`（默认 30s）宽限后记录 `child_aborted`。
- **接入 AGY 子 Agent：** 安装 [Pi ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) 后，在 Persona 中配置 `"packages": ["@maxiaochao/pi-acp"]` 与 `agy/...` 模型即可。

```json
{
  "label": "review",
  "concurrency": 2,
  "background": true,
  "tasks": [
    { "name": "api", "prompt": "审查 API 边界。", "agent": "reviewer" },
    { "name": "tests", "prompt": "补充缺失测试覆盖。", "agent": "explorer" }
  ]
}
```

## 工具与命令

- **`herdr_subagents`**：派发 `tasks[]`（`name`、`prompt`、`agent`，可选 `model`/`thinking`、`label`、`concurrency`、`background`）。
- **`herdr_subagents_control`**：`list`（Persona 列表）、`status`（`runId`）、`history`（游标分页，默认 10、上限 50）、`cancel`、`cleanup`。
- **`/herdr-subagents`**：`active`、`history [cursor]`、`focus <n>`、`agents`、`models`、`settings`。

## 配置与 Persona

配置按 `项目 (.pi/herdr-subagents.json)` → `全局 (~/.pi/agent/herdr-subagents.json)` → 默认值合并（`exposure`、`defaultConcurrency`、`maxConcurrency`、`stalledWarningSeconds`、`abortGraceSeconds`、`defaultModel`、`defaultThinking`、`personas`）。自定义 Persona Markdown 放在 `.pi/herdr-subagents/agents/<name>.md` 或 `~/.pi/agent/herdr-subagents/agents/<name>.md`。

| 内置 Persona | 权限 | 用途 |
|---|---|---|
| `worker` | `write` | 前台串行、独立完成代码修改 |
| `explorer` | `read` | 只读代码调研，返回 `file:line` 证据 |
| `reviewer` | `read` | 独立审查 diff/设计，按严重度排序 |

### Parent Resource Loadouts（父资源装载契约）

父 Pi 安装目录是唯一资源权威——子 Agent 只接收绝对本地路径，不自行解析或拉取包：

- `packages`：父 Pi 已安装的精确包名（含嵌套包如 `@maxiaochao/pi-codex-edit`），整包附带所有已启用扩展、技能、提示词与主题；Provider 包（`@maxiaochao/pi-claude-cage`、`@maxiaochao/pi-acp`）须显式列出。
- `extensions`：单个已启用扩展（`<package-name>:<extension-id>` 或独立 ID）。
- `skills`：父 Pi 已生效的技能名（如 `web-browser`）。

选择器拒绝 `npm:`、`git:`、URL、版本号与文件路径；禁用或歧义选择器在创建分屏前失败。可通过 `/herdr-subagents agents` 查看已配置的 Persona 装载清单。子 Agent 还会继承父级信任决策（`--approve` / `--no-approve`），并自动附带响应 `pi.events` 上 `provider-instructions:extension-request` 的父级扩展。

## 测试与架构

Herdr 和 Goal 共用内嵌 Core 的报告协议。子 Agent 空闲不等于任务完成，只接受本次尝试中通过校验的报告。

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/TESTING.md) 与 [ARCHITECTURE.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/ARCHITECTURE.md)。
