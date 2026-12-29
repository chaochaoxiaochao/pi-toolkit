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

## 快速开始

运行 `/codex_pool` 进入交互式设置，用 `/codex_pool status` 查看可用状态。若 ChatGPT 返回订阅信息，还会显示套餐、到期日（本地时间）和自动续订状态。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/docs/usage.zh-CN.md)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/TESTING.md)。
