# Codex Edit 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json)

## 跟着做

在临时 Git 仓库创建 `notes.txt`，只写一行 `draft` 并提交。切到匹配的模型，让 Pi 把该行替换为 `ready`。用 `git diff -- notes.txt` 检查结果。切回不匹配的模型时，底栏应恢复为 `editor: edit`。

- 支持 `Add File`、`Delete File`、`Update File`（多 hunk 与同路径顺序更新）及 `Move to`（保留可执行权限位）。
- 写盘前完整内存预检，安全拦截越界路径、危险软链、路径冲突与过期上下文。

## 常见问题

如果仍显示 `edit`，同时核对模型 API 和模型 ID，再执行 `/reload`。仅模型名匹配还不够。补丁上下文过期或存在多处匹配时，重新读文件并补充能区分位置的上下文，不要强行覆盖。
