# Pi Bot

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-bot)](https://www.npmjs.com/package/@maxiaochao/pi-bot)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-standalone-orange)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/package.json)

说一句话，bot 就会找到项目，在独立的 worktree 里启动一个看得见的 Pi 伙伴，核对结果，只在需要你拍板时找你。

**为什么做：** 同时管几个项目，就要不停地切目录、启动 Pi、逐个盯进度。Pi Bot 接手的就是这三步。它不能合入，也不能推送，这两件事由你点一下来定。

![一句话变成改好、检查过、审查过、等你合入的分支](docs/screenshot.png)

## 需要什么

- 带 systemd 用户会话的 Linux，Node.js 22.13+，Git 2.31+，Pi 1.10+，[Herdr](https://herdr.dev) 0.9.5+
- Pi 里装有 [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) 或完整工具包。伙伴用其中的 `reviewer` 审查；小任务没审查会被退回。
- 定时和只读伙伴的 shell 需要 [bubblewrap](https://github.com/containers/bubblewrap)，例如 `sudo apt install bubblewrap`
- bot 用的模型已登录。默认是 `openai-codex/gpt-6.3-astra`，思考强度 medium。

## 安装与更新

```bash
pi install npm:@maxiaochao/pi-bot
```

然后在 Pi 里运行：

```text
/pi-bot install
/pi-bot status
```

`install` 会写好 systemd 用户服务并启动。想在没登录时也运行，再执行一次 `loginctl enable-linger`。

更新用 `pi update npm:@maxiaochao/pi-bot`，然后重新运行 `/pi-bot install` 重启服务。正在干活的伙伴不受影响。

## 演示

<details>
<summary>看一句话怎样变成合入（GIF）</summary>

![Pi Bot 演示](docs/demo.gif)

</details>

## 快速开始

用 `herdr session attach bot` 打开主对话。先告诉它能动哪些项目：“管 ~/code/shop”，或者“新建一个叫 notes 的项目”。它不会自己在电脑里找。然后直接说“商城的优惠券叠加算错了，看下”。有事等你时，`/pending` 列出来，`/merge 1` 把任务 1 合入本地 `main`。推送永远另外问你。

检查命令不用你写。第一个改这个项目的伙伴会用现成的；没有就补一条，再写一份 verify skill，合入卡片上看得到。

**在手机上：** 在 [Heeler Android 版](https://github.com/chaochaoxiaochao/HeelerAndroid) 里用 SSH 添加这台电脑，加一次就行。带 Bot 功能的版本发现电脑上有 Pi 和 Herdr、但没有 bot 时，会显示“安装 Bot”，点一下就装好，之后 bot 显示在 Agent 页最上面。电脑不用对外开端口。

[使用、设置与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md) · [手机接口](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/protocol.md) · [实测结论](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/measurements.md)

## 怎么工作

```mermaid
flowchart LR
    You["你：手机或终端"] -->|"聊天"| Bot["bot 对话：判断"]
    You -->|"合入、选择、停下"| Service["bot 服务：记录和执行"]
    Bot -->|"派活、回答、验收"| Service
    Service -->|"启动、转告"| Partner["伙伴：worktree 里的 Pi"]
    Partner -->|"汇报、提问"| Service
```

- **bot 服务**是普通程序，也是唯一能写账本的。它启动伙伴、重跑检查命令、核对审查记录、排队合入、跑定时。它不调用模型。
- **bot** 是负责判断的 Pi 会话。大任务会分叉出自己的任务对话，不同任务的内容不会混在一起。
- **伙伴**是完整的 Pi 会话，带你装的扩展和项目的 `AGENTS.md`，最多同时 3 个。

拦住推送和递归删除能防误操作，但不是安全沙箱。

## 测试

见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/TESTING.md)。
