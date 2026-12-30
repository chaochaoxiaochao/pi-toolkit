# 主包配置参考

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md) · [使用指南](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.zh-CN.md) · [整套配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/README.zh-CN.md)

## 配置范围与更新

用 `pi config` 选择要启用的资源。不要直接改 npm 安装目录，更新会替换它。已有 JSON 配置时按字段合并，不要整目录覆盖。

- **主题**：仅在 `~/.pi/agent/settings.json` 未设置主题时写入 `nightowl`。示例选择 Pi 内置的 `dark`。
- **托管指令**：安装和更新会覆盖 Pi 用户目录（默认 `~/.pi/agent`）中的 `AGENTS.md` 以及工具包提供的 `providers/*.md`。更新前先备份改动。若 AGY 配置目录已存在，安装时也会登记规则。项目专用规则放到项目指令中。
- **侧聊与消息边框**：两者是主包扩展，不单独发布。用 `pi config` 按需关闭。外部 ACP Agent 不支持 `/btw`。
- **Git 工作树**：安装器把命令行程序放在 `~/.local/bin` 并安装 Bash 补全。请确认该目录在 `PATH` 中。

## 缓存时长

```bash
PI_CACHE_RETENTION=long pi
```

这会把 `openai` 服务商使用 `openai-responses` 的 GPT-6 系列请求中已有的 `30m` 提示改成 `12h`。它不修改 `openai-codex` 请求，也不保证命中。Claude Cage 使用相同的环境开关，在支持的模型上启用自己的 1 小时策略。

## 各功能在哪里配置

点击文件名查看范围、默认值及校验规则。只列命令或工具参数的功能不需要专用 JSON 文件。

| 子包 | 文件或操作入口 |
|---|---|
| [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.zh-CN.md) | [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.zh-CN.md) |
| [Background Tasks](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.zh-CN.md) | [`background-tasks.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.zh-CN.md#配置) |
| [Cache Export](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/docs/usage.zh-CN.md) | `/cache_export [path] [--open]` |
| [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.zh-CN.md) | [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.zh-CN.md) |
| [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.zh-CN.md) | [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.zh-CN.md) |
| [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md) | [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md) |
| [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.zh-CN.md) | [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.zh-CN.md) |
| [OpenAI Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/docs/usage.zh-CN.md) | `/codex_pool` |
| [Pi Bot](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md) | [`pi-bot.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md#设置) |
| [Scheduler](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/docs/usage.zh-CN.md) | `/schedule add <interval> <prompt>` |
| [Worktree](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/docs/usage.zh-CN.md) | `/worktree start <name> [--base <ref>]` |
