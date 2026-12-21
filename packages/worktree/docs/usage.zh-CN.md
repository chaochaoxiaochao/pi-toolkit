# Worktree 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md)

## 跟着做

先确认仓库已有提交，用 `git status --short` 检查未提交改动；这些改动不会随会话迁移。然后在 Pi 中执行 `/worktree start docs-demo`，在仓库终端执行 `pi-worktree info docs-demo` 核对分支和目录。再次在 Pi 执行同名启动命令会复用工作树。

- **用户命令：** `/worktree start <name> [--base <ref>]` 将当前持久化会话派生到 `<repo>/.worktrees/<name>` 并立即切换，原会话文件保持不变。
- **Agent 工具（`enter_worktree`）：** 复用 `pi-worktree create --json`，在当前回合结束后自动切换；已在目标 worktree 中时（`already-active`）直接继续不中断。详见 [`skills/pi-worktree/SKILL.md`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/skills/pi-worktree/SKILL.md)。
- **Antigravity（Pi ACP）：** 响应 Pi ACP 的 `worktree:acp-request`，交出同一个 `enter_worktree`，让 AGY 像其他模型一样切换 Pi 会话。创建、复用和切换走同一段代码。
- **模型恢复：** 如果 Pi 切换了服务商或模型，Worktree 会刷新一次原服务商并尝试恢复原模型。失败时会话停在新 worktree，不自动发起下一轮。请用 `/model` 选择模型后继续。

## CLI 命令

```bash
pi-worktree create [--base <ref>] [--json] <name>
pi-worktree list
pi-worktree info <name>
pi-worktree out
pi-worktree remove [--force|-f] <name> [<name> ...]
pi-worktree prune
```

- `create` 在主仓库或任意子 worktree 中均幂等，统一创建在 `<main>/.worktrees/<name>` 下，避免嵌套。
- `remove` 对脏目录或未合入 `main` 的分支逐一确认；`--force` 跳过确认但仍严格保护主目录、当前目录与锁定 worktree。

## 常见问题

无需配置文件。用 `--base <ref>` 指定其他起点。`pi-worktree out` 在主工作区打开 shell，不会切换正在运行的 Pi 会话。清理前确认改动已合并且工作树干净，退出该工作树，在主工作区执行 `pi-worktree remove docs-demo`。
