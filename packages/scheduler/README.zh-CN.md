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

## 快速开始

输入 `/schedule add 5m 检查测试进度`，再用 `/schedule list` 查看。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/docs/usage.zh-CN.md)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/TESTING.md)。
