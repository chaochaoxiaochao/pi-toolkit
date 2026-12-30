# 使用 pi-toolkit

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md) · [整套配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/README.zh-CN.md)

## 用一个小改动走通流程

准备一个可信、可丢弃、已有初始提交的 Git 仓库，在仓库中启动 Pi。下文的斜杠命令输入 Pi 编辑器，不是系统终端。

1. 让 Pi 解释一个文件。工作期间可以用 `/btw 这个函数返回什么？` 另开只读侧聊；侧聊不会改文件。
2. 想隔离改动时，在持久化会话里执行 `/worktree start docs-demo`。未提交的文件仍留在原目录。修改前确认新工作目录。
3. 在新工作树中试用[问候命令示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md)。选择支持工具的独立评审模型，运行前先阅读检查脚本。用 `/goal status` 看进度。
4. 如果目标暂停，处理提示的原因，再执行 `/goal resume`。先 `/goal stop` 再重新开始会重设 Git 基准。
5. 合并前检查改动并亲自复跑验收。需要分析用量时用 `/cache_export` 生成本地报告，分享前先检查内容。

## 怎么选工具

- **只跑一次的命令**：让 Pi 在后台运行测试，用 `Alt+J` 看进度，不必再定时轮询。
- **周期性提醒**：`/schedule add 5m 汇报进度` 会在回合边界投递新的提示词。不再需要时记得取消。
- **第二份意见**：需要可见且能随时接管的评审时用 Herdr。Goal 的评审则由扩展在每轮工作结束后自动创建。

## 子包指南

- [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.zh-CN.md)
- [AGY Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/docs/usage.zh-CN.md)
- [Background Tasks](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.zh-CN.md)
- [Cache Export](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/docs/usage.zh-CN.md)
- [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.zh-CN.md)
- [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.zh-CN.md)
- [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md)
- [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.zh-CN.md)
- [OpenAI Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/docs/usage.zh-CN.md)
- [Pi Bot](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md)
- [Scheduler](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/docs/usage.zh-CN.md)
- [Worktree](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/docs/usage.zh-CN.md)

命令找不到时，在终端运行 `pi list` 和 `pi config` 检查安装和启用状态。不要重复安装内嵌子包。更改安装后重启 Pi。
