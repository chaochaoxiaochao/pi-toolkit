# Pi Goal

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-goal)](https://www.npmjs.com/package/@maxiaochao/pi-goal)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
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

## 用法与演示

<details>
<summary>观看一次 /goal start 运行（GIF）</summary>

![Goal 运行演示](docs/demo.gif)

</details>

```text
/goal 让 CSV 导出正确处理带引号的逗号   # 固定提问，然后写出 .pi/goals/<名>/
/goal start csv-quotes                   # 先运行一次检查（必须失败），再开始
/goal status                             # 等同于 /goal
/goal resume                             # 继续当前或 blocked 的 goal（blocked 时重新计数）
/goal stop                               # 结束 goal
```

1. **提问。** `/goal <任务>` 把一份固定的脚本（`prompts/interview.md`）发给模型。模型先读代码，再在一轮里问固定的五个问题，每题附上推荐答案：目标、怎样算做完（列出验收条目和检查命令）、禁区、能否发布、报告写什么。它起草验收测试和 goal 文件，并展示检查现在会失败。它不开始做任务。
2. **开始。** `/goal start <名>` 校验文件，运行一次检查。如果检查已经通过就拒绝开始，否则把 goal 发给模型。
3. **循环。** 模型每次要停下（`agent_before_settle`），扩展就运行检查。无论结果如何，独立只读评审 Agent 都会分析本轮结果。脚本通过且评审判定完成才算达标。没通过就把失败原因、检查输出或未满足的条目交给工作模型。默认连续失败三次后暂停（`blocked`）。修好原因后用 `/goal resume` 继续。

默认在前台运行。要在后台跑，就在另一个终端或 Herdr 窗格里启动 Pi，把命令作为第一条消息：`pi --approve "/goal start <名>"`。打印模式（`-p`）下，命令会等到 goal 结束才返回。

## Goal 文件

每个 goal 是一个目录，由提问环节写出，放在仓库里：

```text
.pi/goals/csv-quotes/
  goal.md       # 下面的 goal 文件
  check.sh      # 验收测试，以及它需要的其他文件
```

```markdown
---
check: bash .pi/goals/csv-quotes/check.sh && npm test
publish: allowed        # 或 forbidden
judge: |                # 命令测不了的评判标准，每行一条
  README 写明怎么运行，并给出准确的输出。
judge_model: openai-codex/gpt-6.3-astra
---
## Objective
## Done
## Off limits
## Report
```

上面的字段和小节都是必填的，所以提问环节漏了哪个问题，goal 就启动不了。可选字段：

```yaml
repos: [., services/api]         # 默认 [.]；评判看得到的 Git 仓库，相对 goal 根目录
protect: [fixtures/input.csv]    # goal 目录以外也要锁定的文件
max_failures: 5                  # 默认 3
```

goal 根目录就是 Pi 运行的目录。检查在这里用 bash 运行，30 分钟后会被停止；项目命令需要在某个仓库里跑时，检查自己 `cd` 进去。0.1.0 的写法（单个 `.pi/goals/<名>.md`，测试列在 `protect` 里）仍然可用。

**多个仓库。** 根目录是父目录、任务要改的仓库被它的 `.gitignore` 忽略，或者根目录下有好几个仓库时，把每个仓库都列在 `repos` 里。只自动收集所列仓库的 Git 改动。此选项不限制评审读取文件的范围。

**暂停后怎么继续？** 修好原因后执行 `/goal resume`。在 `blocked` 状态，`/goal start <同名目标>` 也会恢复：重新读取文件、清零失败次数、保留已有仓库的 Git 基准，跳过首次检查。不要先 `stop`。`/goal stop` 会结束这次任务，之后重新启动会记录新的基准。新任务启动时先检查是否已经达标，最长 30 分钟，可用 `/goal status` 看进度。完整指令仍发给工作模型，不再刷屏。

## 配置

`~/.pi/agent/goal.json`，可选：

```json
{ "judgeModel": "openai-codex/gpt-6.3-astra" }
```

`judgeModel` 只指定访谈推荐的评审模型。未设置时，访谈列出可用聊天模型。实际评审使用目标文件中的 `judge_model`，不跟随主会话切换。

### 只读评审 Agent

选择支持 Pi 独立会话和工具的聊天模型，格式为 `provider/model`。启动前检查模型是否可用，然后运行首次检查。首次检查用于确认目标尚未达成，不调用评审。

每轮工作结束后，独立 Pi 会话收到目标、标准、Git 改动、检查结果和近期工作记录（检查输出和工作记录各取末尾 8,000 字符）。它能读取目标根目录下的文件，包括 Git 忽略的文件。请选用可信的服务商，不要在工作目录和日志中放敏感信息。评审不能执行 shell 命令或编辑文件。

只接受 `goal_verdict` 提交的判决。`complete` 要求脚本通过；`continue` 把证据退回工作模型；`fix_verify` 和 `blocked` 暂停等用户处理，不自动改脚本。漏交提醒一次；再次漏交、服务商报错或评审超过 5 分钟则暂停。有效判决和本轮 ID 保存在会话中。

## 行为

- **工作模型不能宣布完成。** 只有评审能调用 `goal_verdict`，检查失败时不允许提交 `complete`。
- **主动报告阻塞。** 只有 `active` 的 goal 提供 `goal_block(reason)`。遇到验收脚本错误或危险、必须越权才能继续、外部条件无法满足时，模型可直接调用，不必先失败一次。普通测试失败仍应修复实现。调用后状态变为 `blocked`，不增加失败次数，不再自动跑检查或评判。`/goal status` 可查看原因。模型在本轮只能写报告，不能继续调用工具。你确认后可在普通对话里让它修脚本，再用 `/goal resume` 重新锁定文件并继续。
- **使用限制。** 启动时的首次检查仍会执行，先确认脚本安全。如果使用 `--tools` 白名单，须包含 `goal_block`。否则模型只能文字报告，不能阻止自动重试。
- **锁定文件。** goal 运行期间，写 goal 目录和 `protect` 里任何路径都会被拦住；每次检查前还会比对它们的 SHA-256，往 goal 目录里新增文件也算改动。文件被改过，即使检查现在通过，goal 也会变为 blocked。锁定的路径被 Git 忽略时，`/goal start` 会提醒，因为这样它没法和 goal 一起提交。
- **状态存在会话里。** 状态和失败次数是会话条目，会跟着 `/resume`、`/fork` 和 `/tree` 走。按 Esc，或者模型调用在 Pi 重试后仍然失败（限流、余额为零），都会跳过这一次检查且不计失败，goal 保持活动。
- **每次工具调用后比对哈希。** 脚本绕过写入锁改了锁定文件，这次调用一结束 goal 就变为 blocked。
- **发布** 只是给模型的指令，扩展不强制执行。如果很重要，用项目守卫来强制。

## 限制

写入锁只匹配工具参数和命令文本。模型自己写脚本再运行、`sh -c`、用变量拼路径，都能绕过它；这时下一次停下时的哈希比对会把 goal 变为 blocked。

## 测试

见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md)。
