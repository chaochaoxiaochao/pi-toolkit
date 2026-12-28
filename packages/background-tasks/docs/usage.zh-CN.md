# Background Tasks 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md)

## 跟着做

在有测试脚本的项目里让 Pi 在后台启动测试，同时阅读 README。按 `Alt+J` 查看命令、耗时和最近输出，按 `Esc` 关闭面板，任务继续运行。前台长命令跑久了可按 `Alt+G` 不杀进程直接转入后台。收到完成通知后，让模型指出首个失败用例，不必把整份日志塞进上下文。

## Agent 工具（`bash` 与 `background_task`）

- **`bash`** 套壳包装 Pi 原生 `bash`，提供单一执行入口：
  - 短命令或下一步立刻依赖结果的命令直接前台同步运行（显式 `timeout` 上限 **600s**）。在交互模式（`tui` / `rpc`）下，未显式指定 `timeout` 的前台命令跑满 **120s** 自动不杀进程转入后台。
  - 预计超过约 2 分钟、一次性条件等待（如 `until` 循环）或有独立并行工作时传 `run_in_background: true`（无需末尾 `&`；默认超时 **1800s**，默认范围 `1`–`7200`）。
  - 前台 `bash` 运行中按 **`Alt+G`** 或发送 **`steer` 插话**（运行超过 5 秒后）会无损转入后台，不杀子进程、不丢输出字节。`print`/`json` 非交互模式与 Codemode 嵌套调用始终保持原生同步。
- **`background_task`** 固定为 `model-only`（不通过 Codemode 暴露），管理最多 **4** 个并发运行任务：

```text
bash({ command: "npm test", run_in_background: true, description: "Run workspace test suite", timeout: 600 })
background_task({ action: "list" })
background_task({ action: "output", id: "<task-id>" })
background_task({ action: "cancel", id: "<task-id>" })  # 仅有一个运行中任务时可省略 id
```

- **`output`** 读取运行中的任务时，只返回 Agent 上次查看之后的新内容；没有新内容会直接说明。已结束的任务返回有界末尾。
- 不提供 `wait` 动作：命令进入后台后，Agent 只继续独立工作，没有独立工作就结束本轮，完成后自动唤醒。

## 交互与底栏控制

点击最底部状态行的 **`1 shell` / `N shells`** 或按 **`Alt+J`** 查看面板；前台 `bash` 运行时按 **`Alt+G`** 转入后台：

- **单个运行中任务：** 直接进入 **Shell details**。**多个任务：** 进入 **Background** 列表（`↑`/`↓`、`Enter` 或点击，展示运行中 + 最近 20 条已完成）。
- **快捷键：** `←` 返回列表，`Esc` 关闭，`x` 停止选中任务。打开面板时自动隐藏底栏，关闭后恢复。
- 基于 Pi 原生 `createLocalBashOperations()` 本地执行（透传配置里的 `shellPath` 与 `shellCommandPrefix`），无 `/bg` 命令，不依赖终端复用器。

## 完成唤醒、缓存保活与限制

- **安全边界投递：** 仅在任务完成时唤醒主 Agent，只汇报**状态与日志路径**（不自动灌入原始 stdout/stderr）；通过 `output` 拿到已完成任务的结果后自动消费提醒。
- **等待期缓存保活：** 主会话空闲等待后台任务时，Toolkit Core 在缓存 TTL 的 90% 处触发隐藏刷新（`toolkit-cache-refresh`，不进对话历史），掉命中或用户发言即停止。详见 [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md)。
- **输出与清理上限：** 最多 **4** 个并发后台任务；`output` 返回末尾 **100 行 / 8 KiB**；磁盘日志单任务上限 **32 MiB**、单会话 **256 MiB**（`0700`/`0600` 临时文件）。退出、`/new`、`/resume`、`/fork`、`/reload` 时清理进程组与临时日志。

## 配置

可选配置放在 Pi 配置目录下的 `~/.pi/agent/background-tasks.json`：

```json
{
  "maxTimeout": 14400,
  "shortcuts": {
    "togglePanel": "alt+j",
    "moveToBackground": "alt+g"
  }
}
```

- **`maxTimeout`**：提高 `run_in_background: true` 允许的最大 `timeout`（默认上限 `7200` 秒，支持 `7200`–`2147483` 之间的整数秒，无效值回退到 `7200`）。修改后重启 Pi 生效，任务默认超时仍为 `1800` 秒。
- **`shortcuts.togglePanel`**（默认 `"alt+j"`）和 **`shortcuts.moveToBackground`**（默认 `"alt+g"`）：支持任意 Pi `KeyId` 字符串（如 `"alt+b"`、`"ctrl+shift+b"`、`"f6"`），设为 `null` / `false` / `""` / `[]` 可禁用对应快捷键，避免与 `~/.pi/agent/keybindings.json` 冲突。无效值回退默认值；修改后在 Pi 内执行 `/reload`（或重启）生效。禁用 `togglePanel` 后仍可点击底栏计数打开面板；禁用 `moveToBackground` 后 120 秒自动转后台与 5 秒 `steer` 转后台不受影响。

## 常见问题

没有 `/bg` 命令。每次调用直接在 `bash` 上指定 `timeout`。四个名额都占用时，等其中一项完成或取消它；前台命令达到 120s 时若槽位已满会留在前台继续运行而不会杀进程。切换会话前先保存需要的诊断信息，不要直接公开原始日志。
