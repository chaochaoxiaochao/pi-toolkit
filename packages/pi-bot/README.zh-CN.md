# Pi Bot

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-bot)](https://www.npmjs.com/package/@maxiaochao/pi-bot)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.11.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-standalone-orange)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/package.json)

在手机上说一句话，bot 就把事办了：启动一个看得见的 Pi 伙伴，核对结果，只在需要你拍板时找你。

**为什么做：** 同时管几个项目，就要不停地切目录、启动 Pi、逐个盯进度。Pi Bot 接手的就是这三步，不属于任何项目的小东西也能做。它不能合入，也不能推送，这两件事由你点一下来定。

![伙伴在自己的 worktree 里修好问题并汇报，分支等你合入](docs/screenshot.png)

## 需要什么

- 带 systemd 用户会话的 Linux，Node.js 22.19+，Git 2.31+，Pi 1.11+，[Herdr](https://herdr.dev) 0.9.5+
- [Heeler Android 版（Bot 手机端界面）](https://github.com/chaochaoxiaochao/HeelerAndroid/blob/main/README-zh.md#bot)，用来跟 bot 对话和管理任务
- 可选：Pi 里装 [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) 或完整工具包，想让人审查时用
- 定时和只读伙伴的 shell 需要 [bubblewrap](https://github.com/containers/bubblewrap)，例如 `sudo apt install bubblewrap`
- 一个在 Pi 里登录过的模型。默认是 `openai-codex/gpt-6.3-astra`，思考强度 medium。扩展提供的模型和账号池也能用。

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

**从 0.2.0 或更早升级：** App 也要一起更新，两边版本要配套，对不上时 App 会提示你更新哪一边。性格文件、项目和定时都保留。任务和对话从头开始，旧文件留在 `~/.pi/agent/pi-bot/backup-0.2/`。

## 演示

<details>
<summary>看伙伴干活和合入（GIF）</summary>

![Pi Bot 演示](docs/demo.gif)

</details>

## 快速开始

Pi Bot 的手机端界面集成在 **[Heeler Android 版（Bot 功能说明与截图）](https://github.com/chaochaoxiaochao/HeelerAndroid/blob/main/README-zh.md#bot)**。在 Heeler 里用 SSH 添加一次这台电脑（无需对外开端口）；电脑上有 Pi 和 Herdr、但没有 bot 时，App 会显示一键“安装 Bot”，装好后固定在 Agent 页最上面。

- “做一个鹈鹕骑车html”：直接做，做完点一下文件，在 Heeler 的隔离预览页里打开。
- “管 ~/code/shop”：把项目加进它能动的名单。它不会自己在电脑里找。然后说“商城的优惠券叠加算错了，看下”。
- 一句话里说几件互不相干的事，每件都是一个任务，有自己的 Agent。你那句话下面写着它算在哪件事里，点“改”就能换。
- Agent 要问你时直接弹卡片，写明为什么问、每个选项会怎样。合入本地 `main` 和推送各点一次；打字说“合入”不算。
- “背景再深一点”会接着同一件事做，做完了的也行。只说“停”、没说停哪件时，什么都不会停，先问你。
- “以后说短点”对所有事都算；“以后 Heeler 的按钮都用圆角”只在那个项目里算。

[使用、设置与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md) · [手机接口](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/protocol.md) · [实测结论](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/measurements.md) · [模拟器试用记录](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/emulator-log.md)

## 怎么工作

```mermaid
flowchart LR
    You["你：手机"] -->|"聊天"| Bot["bot：判断"]
    You -->|"合入、选择、停下"| Ledger["服务：记录和执行"]
    subgraph 同一个进程
        Bot -->|"派活、转话、核对"| Ledger
    end
    Ledger -->|"启动、转告"| Partner["每件任务一个 Agent：Herdr 里的 Pi"]
    Partner -->|"汇报"| Ledger
    Partner -.->|"提问"| You
```

- **服务**是唯一能写账本的。它启动伙伴、重跑检查命令、排队合入、跑定时。任务怎么从一个状态到另一个状态，只看一张表；手机显示的就是服务给的结果。
- **bot** 用 [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) 跑在服务里。每一步先存下来，回答到一半崩了，重开后不丢也不重复。它一次只处理一句话，你的话优先，所以两件事不会混进同一个回答。
- **伙伴**就是干活的 Agent：一件任务一个，是完整的 Pi 会话，带你装的扩展和项目的 `AGENTS.md`，最多同时 3 个在干活。一个项目是一个 Herdr workspace，一件任务是里面的一个 tab。你对任务说的话直达伙伴，它的提问也直接到你，不经 bot 转述。用 `herdr session attach bot` 或在手机上可以看它干活、插话。AGY 模型通过 [Pi ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) 0.2.0 及以上使用。

推送、递归删除，以及不能确认是只读的 `gh` 命令（包括 `gh api` 合入），都会先停下来等你点卡片。这能防误操作，但不是安全沙箱：伙伴自己写的脚本里做了什么，它看不出来。

## 测试

见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/TESTING.md)。
