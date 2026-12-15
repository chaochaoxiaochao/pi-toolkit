# Pi OpenAI Account Pool

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-openai-account-pool)](https://www.npmjs.com/package/@maxiaochao/pi-openai-account-pool)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/package.json)

在 Pi 内置 `openai-codex` Provider 背后接入多个 ChatGPT Plus/Pro OAuth 账号（`/codex_pool`），遇到配额耗尽或授权失效时自动静默切换。

**为什么做：** 单账号高频使用 Codex 容易撞上限打断长任务；将本人授权的多个账号并列存于 `auth.json`，仅在明确配额/授权失败且尚未输出前自动切换，同会话无缝续跑。

![真实 /codex_pool status 多账号状态、冷却与首选标记面板](docs/screenshot.png)

## 安装与更新

未内嵌在 `@maxiaochao/pi-toolkit` 中，可自由共存；仅安装不改变行为，执行 `/codex_pool` 添加账号后生效。

```bash
pi install npm:@maxiaochao/pi-openai-account-pool
pi update npm:@maxiaochao/pi-openai-account-pool
```

## 命令与演示

<details>
<summary>查看 /codex_pool status 与切号演示动图（GIF）</summary>

![/codex_pool status 与手动切号演示](docs/demo.gif)

</details>

```text
/codex_pool            交互式添加向导（首次自动迁移现有登录）
/codex_pool status     显示状态面板并后台刷新 5h/周配额（★首选、●当前会话）
/codex_pool use [n]    设置全局首选账号（`use auto` 恢复编号顺序）
/codex_pool remove     移除账号（支持 `remove 2` 或 `remove email`）
/codex_pool off        卸载前恢复原生单账号登录
```

## 切换策略与凭据边界

- **严格切号条件：** **仅**在结构化 `usage_limit_reached` 或明确授权失效（`invalid_grant`、强制刷新后仍 `401`），且**尚未向外输出任何内容前**切换。普通 `429`、`5xx` 与网络错误绝不切号。
- **凭据权威：** `~/.pi/agent/auth.json` 仍是唯一凭据存储（主 `openai-codex` 条目只存非秘密引用）。跨进程冷却与 30 秒单探针恢复租约存在 `~/.pi/agent/openai-account-pool/state.json`。
- **会话粘性：** 活动会话保持绑定当前可用账号以保住 Prompt Cache；过期令牌加锁刷新，避免多进程重复换票。

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/TESTING.md)。
