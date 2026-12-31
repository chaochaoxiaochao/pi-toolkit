# Pi Goal

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-goal)](https://www.npmjs.com/package/@maxiaochao/pi-goal)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/package.json)

用固定的提问环节（`/goal <任务>`）把模糊任务变成用户审过的 goal，然后让 Pi 一直做，直到检查通过且独立评审确认完成。

**为什么：** 让 Agent 自己判断做没做完，它往往给自己定一个容易达到的标准。这里由用户审过的命令来判断，运行期间 Agent 不能改这条命令和它的测试。

![谎称做完被失败的检查送回，修好后 goal 完成](docs/screenshot.png)

## 安装与更新

已**内嵌并默认启用**于 `@maxiaochao/pi-toolkit`，二者只装其一：

```bash
pi install npm:@maxiaochao/pi-goal
pi update npm:@maxiaochao/pi-goal
```

## 演示

<details>
<summary>观看一次 /goal start 运行（GIF）</summary>

![Goal 运行演示](docs/demo.gif)

</details>

## 快速开始

在 Git 仓库输入 `/goal 给问候命令补充使用说明`。启动前确认五个问题的答案，并审查验收命令。

独立评审退回任务时，`[goal-check]` 会附上 `review.log` 路径。检查或评审运行期间，输入框下方会直接显示当前日志的 `tail -f` 命令，结束后自动清除。用 `/goal status` 查看两份日志和调试副本的位置。标准检查每次都使用独立的新副本，评审直接修正原始文件。

运行中要改目标或检查脚本，先 `/goal stop`，改完再 `/goal resume`，原来的 Git 基准会保留。

已完成的目标会留在页脚，直到你用 `/goal <任务>` 开始下一个；`/goal status` 仍能查到它。

Goal 不限制检查或评审的总时长。在检查脚本中给可能卡住的步骤设置超时，超时后返回 124，由独立评审排查原因。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) · [goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh)

## Goal 原理与流程

`/goal <任务>` 只整理验收方案，供你审查。执行 `/goal start <名称>` 才会启动。Pi 记录各仓库的起始提交，锁定验收文件，并先跑一次检查。如果检查已经通过，Pi 会拒绝启动，提示你重新审查验收标准。

```mermaid
flowchart TD
    Worker["工作 Agent：主 Pi 会话"] --> Boundary["Pi：agent_before_settle"]
    Boundary --> Check["Goal 扩展运行验收命令"]
    Check --> Review["独立评审 Agent 查看证据，调用 goal_verdict"]
    Review --> Decision{"Goal 扩展处理评审结论"}
    Decision -->|"检查通过 + complete"| Done["目标完成"]
    Decision -->|"重试或检查已修正"| Worker
    Decision -->|"阻塞或达到连续失败上限"| Paused["暂停：修复阻塞原因后 /goal resume"]
```

1. **工作 Agent：** 主 Pi 会话收到目标和评分标准，负责修改项目。工作 Agent 不能改动锁定的验收文件，也不能把目标标记为完成。
2. **即将空闲：** Goal 监听 `agent_before_settle`。Pi 即将停止自动工作时触发此事件，扩展还可以要求继续一轮。最终的 `agent_settled` 只通知 Pi 已结束，不驱动检查循环。工作 Agent 被中止、模型调用报错，或当前会话仍有运行中的后台任务 / 待投递完成通知时，本轮不跑检查。
3. **验收检查：** 扩展直接运行 `goal.md` 的 `check` 命令，用当前项目内容做验收，不由任何 Agent 代跑。目录式 goal 的 `GOAL_DIR` 指向锁定目录的一份新副本，与工作 Agent 的调试副本分开。退出码 `0` 表示通过，`124` 表示超时。
4. **评审 Agent：** 独立的 Pi 会话用 `judge_model` 查看评分标准、检查结果（即使失败）、Git 差异和近期工作记录。它用 `goal_verdict` 提交有证据的结论，不能运行 shell 命令。
5. **处理结论：** 检查通过且评审给出 `complete` 才算完成。若为 `continue`，且未达到 `max_failures`，扩展把 `[goal-check]` 反馈交回同一个工作 Agent，并向 Pi 返回 `continue: true`。若为 `fix_verify`，评审只修正检查文件，不改 `goal.md`，下一轮用修正后的检查，不计一次工作失败。评审给出 `blocked` 或达到失败上限时，暂停等你处理。

## 测试

见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md)。
