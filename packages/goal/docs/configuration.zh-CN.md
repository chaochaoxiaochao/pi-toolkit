# Goal 配置参考

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md) · [用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md)

示例：[`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json)。只把所需字段合并到 `~/.pi/agent/goal.json`，不要直接覆盖原文件。

```json
{
  "judgeModel": "openai-codex/gpt-6.3-astra",
  "judgeThinking": "medium"
}
```

`judgeModel` 是**访谈推荐值**，不是运行时覆盖项。不设时，访谈列出可用聊天模型。实际评审使用已确认目标文件中的模型。请确认示例模型在你的环境可用、支持工具及独立会话。`agy/...` 等 ACP 模型不能做评审：访谈不会列出，启动时会直接拒绝。

`judgeThinking` 是评审模型的思考等级，用于目标文件没有写 `judge_thinking` 的目标。等级在目标启动或恢复时确定，访谈也会推荐这个值。

## 项目文件

把 [goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh) 一起放进 `.pi/goals/greet/`。每个目标仓库至少要有一个提交。目标根目录是启动 Pi 的目录。

| 字段 | 规则 |
|---|---|
| `check` | 必填，Bash 命令。退出码 0 表示通过，124 表示超时（`timed_out`），其他非零码表示失败。需要切目录时显式写 `cd`。 |
| `publish` | 必填，`allowed` 或 `forbidden`。它是给模型的指令，不是系统权限检查。 |
| `judge` | 必填，多行字符串，每行一条标准。 |
| `judge_model` | 必填，格式 `provider/model`，不随工作模型切换。 |
| `judge_thinking` | 可选，评审模型的思考等级：`off`、`minimal`、`low`、`medium`、`high`、`xhigh` 或 `max`。优先于 `goal.json` 的 `judgeThinking`；两者都不设时用 Pi 默认值。模型不支持的等级由 Pi 自动降到可用等级。 |
| `max_failures` | 正整数，默认 3。 |
| `repos` | 非空的相对 Git 仓库路径列表，默认 `[.]`。要收集嵌套仓库的 Git 改动，需显式列出。 |
| `protect` | 额外锁定的文件列表，可省略，目标目录已自动锁定。 |

`## Objective`、`## Done`、`## Off limits` 和 `## Report` 四节均不可为空。运行中不要修改验收标准。访谈首次执行检查前就要确认脚本安全。

## 评审 Agent

选择支持 Pi 独立会话和工具的聊天模型，格式为 `provider/model`。启动前检查模型是否可用，然后运行首次检查。首次检查只有超时才调用评审。

目录形式的目标使用 `check: bash "$GOAL_DIR/check.sh"`。工作目录仍是项目根目录，`GOAL_DIR` 指向本轮从锁定目录生成的新副本。引用同目录的辅助文件时用这个变量，不要写死项目里的 `.pi/goals/` 路径。目标目录只放普通文件和目录，不支持符号链接或特殊文件。目录外列入 `protect` 的文件不会被复制。

旧命令 `bash .pi/goals/<名>/check.sh` 完全匹配时也从副本执行。其他自定义命令不会自动改写，写死的路径需自行调整。单文件 `.md` 目标没有副本。

Goal 不限制检查或评审的总时长。服务商的请求限制仍然有效。在 `check.sh` 里给可能卡住的步骤设置超时，保留退出码 124 专门表示超时，并传到最外层命令。例如使用 GNU `timeout`：

```bash
timeout 120s ./wait-for-service || {
  rc=$?
  if [ "$rc" -eq 124 ]; then echo "wait-for-service exceeded 120s" >&2; fi
  exit "$rc"
}
```

每轮工作结束后，独立 Pi 会话收到目标、标准、Git 改动、检查结果和近期工作记录（检查输出和工作记录各取末尾 8,000 字符）。它能读取目标根目录下的文件，包括 Git 忽略的文件。请选用可信的服务商，不要在工作目录和日志中放敏感信息。评审不能执行 shell 命令；它只能写 goal 目录里的文件，不能改 `goal.md`，修正次数用完后就不能再写。

只接受 `goal_verdict` 提交的判决。`complete` 要求脚本通过；`continue` 把证据退回工作模型；`fix_verify` 要求评审先改好验收脚本：Pi 重新锁定，不计失败，下一轮执行修正后的脚本（首次检查则立即重跑），每次启动或恢复后最多两次；`blocked` 暂停等用户处理。漏交提醒一次；再次漏交或服务商报错则暂停。有效判决和本轮 ID 保存在会话中。
