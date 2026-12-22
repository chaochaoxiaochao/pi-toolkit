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

独立评审退回任务时，`[goal-check]` 会附上 `review.log` 路径。用 `/goal status` 查看两份日志和调试副本的位置。标准检查每次都使用独立的新副本，评审直接修正原始文件。

已完成的目标会留在页脚，直到你用 `/goal <任务>` 开始下一个；`/goal status` 仍能查到它。

Goal 不限制检查或评审的总时长。在检查脚本中给可能卡住的步骤设置超时，超时后返回 124，由独立评审排查原因。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) · [goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh)

## 测试

见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md)。
