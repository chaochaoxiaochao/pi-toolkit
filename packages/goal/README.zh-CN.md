# Pi Goal

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-goal)](https://www.npmjs.com/package/@maxiaochao/pi-goal)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/package.json)

用固定的提问环节（`/goal <任务>`）把模糊任务变成用户审过的 goal，然后让 Pi 一直做，直到 goal 的检查命令通过。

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
3. **循环。** 模型每次要停下（`agent_before_settle`），扩展就运行检查。分类模型只在检查通过后评判；可选的只读评审 Agent 也会分析失败的检查。两者都通过才算完成。没通过就把失败原因、检查输出或未满足的条目交给工作模型。默认连续失败三次后暂停（`blocked`）。修好原因后用 `/goal resume` 继续。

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
judge_model: opencode/jev-1.13-free   # 分类（decision）模型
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
pass_probability: 0.8            # 默认取 goal.json，没有则 0.9
```

goal 根目录就是 Pi 运行的目录。检查在这里用 bash 运行，30 分钟后会被停止；项目命令需要在某个仓库里跑时，检查自己 `cd` 进去。0.1.0 的写法（单个 `.pi/goals/<名>.md`，测试列在 `protect` 里）仍然可用。

**多个仓库。** 根目录是父目录、任务要改的仓库被它的 `.gitignore` 忽略，或者根目录下有好几个仓库时，把每个仓库都列在 `repos` 里。没列出的仓库评判看不到，里面的改动不算数。

**暂停后怎么继续？** 修好原因后执行 `/goal resume`。在 `blocked` 状态，`/goal start <同名目标>` 也会恢复：重新读取文件、清零失败次数、保留已有仓库的 Git 基准，跳过首次检查。不要先 `stop`。`/goal stop` 会结束这次任务，之后重新启动会记录新的基准。新任务启动时先检查是否已经达标，最长 30 分钟，可用 `/goal status` 看进度。完整指令仍发给工作模型，不再刷屏。

## 配置

`~/.pi/agent/goal.json`，可选：

```json
{ "judgeModel": "opencode/jev-1.13-free", "passProbability": 0.9 }
```

- `judgeModel`：提问环节提供的分类模型。提供方可能列出你的账号调不了的分类模型；不设置时，提问环节会列出所有可用的。
- `passProbability`：每条评判标准需要的概率，大于 0、不超过 1。goal 文件里的 `pass_probability` 会覆盖它。

### 只读评审 Agent

要让评审也分析失败的检查，在目标里写 `judge_model: agent:provider/model`，或在访谈配置 `judgeModel` 中使用相同前缀。选择支持 Pi 独立会话和工具的聊天模型。该目标不再调用分类模型，概率阈值只适用于分类模型。启动时仍先跑首次检查。

每轮工作结束后，独立 Pi 会话收到目标、标准、Git 改动、检查结果和近期工作记录（检查输出和工作记录各取末尾 8,000 字符）。它能读取目标根目录下的文件，包括 Git 忽略的文件。请选用可信的服务商，不要在工作目录和日志中放敏感信息。评审不能执行 shell 命令或编辑文件。

只接受 `goal_verdict` 提交的判决。`complete` 要求脚本通过；`continue` 把证据退回工作模型；`fix_verify` 和 `blocked` 暂停等用户处理，不自动改脚本。漏交提醒一次；再次漏交、服务商报错或评审超过 5 分钟则暂停。有效判决和本轮 ID 保存在会话中。

## 行为

- **由检查判断，不由模型判断。** 模型没有任何工具能把 goal 标为完成。
- **主动报告阻塞。** 只有 `active` 的 goal 提供 `goal_block(reason)`。遇到验收脚本错误或危险、必须越权才能继续、外部条件无法满足时，模型可直接调用，不必先失败一次。普通测试失败仍应修复实现。调用后状态变为 `blocked`，不增加失败次数，不再自动跑检查或评判。`/goal status` 可查看原因。模型在本轮只能写报告，不能继续调用工具。你确认后可在普通对话里让它修脚本，再用 `/goal resume` 重新锁定文件并继续。
- **使用限制。** 启动时的首次检查仍会执行，先确认脚本安全。如果使用 `--tools` 白名单，须包含 `goal_block`。否则模型只能文字报告，不能阻止自动重试。
- **锁定文件。** goal 运行期间，写 goal 目录和 `protect` 里任何路径都会被拦住；每次检查前还会比对它们的 SHA-256，往 goal 目录里新增文件也算改动。文件被改过，即使检查现在通过，goal 也会变为 blocked。锁定的路径被 Git 忽略时，`/goal start` 会提醒，因为这样它没法和 goal 一起提交。
- **状态存在会话里。** 状态和失败次数是会话条目，会跟着 `/resume`、`/fork` 和 `/tree` 走。按 Esc，或者模型调用在 Pi 重试后仍然失败（限流、余额为零），都会跳过这一次检查且不计失败，goal 保持活动。
- **评判。** 检查通过还不够：扩展另开一次全新上下文的模型调用，把评判标准和 goal 开始以来每个列出仓库里的全部改动（diff 加上改动和新增的文件，路径带仓库前缀）交给它，它接受才算完成。分类（decision）模型对每条标准回答一个是否问题，答案是该条成立的概率，每条都要达到 `pass_probability`。`/goal start` 会先试探一次评判模型，缺凭据在开跑前就会暴露。评判本身跑不了时，goal 直接变为 blocked，不算模型的失败次数。
- **每次工具调用后比对哈希。** 脚本绕过写入锁改了锁定文件，这次调用一结束 goal 就变为 blocked。
- **发布** 只是给模型的指令，扩展不强制执行。如果很重要，用项目守卫来强制。

## 限制

写入锁只匹配工具参数和命令文本。模型自己写脚本再运行、`sh -c`、用变量拼路径，都能绕过它；这时下一次停下时的哈希比对会把 goal 变为 blocked。

## 测试

见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md)。
