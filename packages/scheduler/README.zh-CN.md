# Pi Scheduler

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-scheduler)](https://www.npmjs.com/package/@maxiaochao/pi-scheduler)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/package.json)

在当前 Pi 会话内注册周期性 `/schedule` 提醒，支持顶部实时状态栏并在安全回合边界通过 `followUp` 投递。

**为什么做：** 轮询 CI、部署或长任务时不想人工反复发指令，也不想打断正在执行的回合；会话级定时队列让模型自动定时跟进，退出即清理无残留。

![多任务定时状态栏与 /schedule list](docs/screenshot.png)

## 安装与更新

已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装，勿重复安装：

```bash
pi install npm:@maxiaochao/pi-scheduler
pi update npm:@maxiaochao/pi-scheduler
```

## 用法与演示

<details>
<summary>查看 /schedule add / list / cancel 演示动图（GIF）</summary>

![Scheduler 实时交互演示](docs/demo.gif)

</details>

```text
/schedule Check CI; report completion or failure.        # 默认每 20s 一次
/schedule add 5m Check deployment health.                # 自定义周期（1s–7d）
/schedule list                                           # 查看活动定时任务
/schedule cancel [schedule-id]                           # 仅有一个时可省略 ID
/schedule clear                                          # 清空全部
```

Agent 工具：`schedule({ action: "add" | "list" | "cancel" | "clear", every?, prompt?, id? })`（`add` 必须传 `every`）。

## 语义

- **安全投递：** 统一通过 `followUp` 排队等待当前回合结束；同一 schedule 最多积压 **1** 次，漏拍自动合并。
- **会话级清理：** `/new`、`/resume`、`/fork`、`/reload` 或退出时自动清理全部 timer。

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/TESTING.md)。
