# Goal 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json)

## 跟着做

准备一个有初始提交的临时 Git 仓库和 Node.js。将示例中的两个文件放到 `.pi/goals/greet/`，在 `goal.md` 指定可用且支持工具的评审模型，并先阅读脚本。执行 `/goal start greet`。首次检查应发现缺少文件；工作模型补齐文件后，脚本检查两种输入，评审检查是否硬编码以及文档是否完整。

[goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh)

```text
/goal start greet
/goal status
```

使用现成示例只需要这两条命令。要从头设计其他目标，则从 `/goal <任务>` 开始。

1. **提问。** `/goal <任务>` 把一份固定的脚本（`prompts/interview.md`）发给模型。模型先读代码，再在一轮里问固定的五个问题，每题附上推荐答案：目标（含预计用时）、怎样算做完（列出验收条目和检查命令）、禁区、能否发布、报告写什么。它起草验收测试和 goal 文件，并展示检查现在会失败。它不开始做任务。
2. **开始。** `/goal start <名>` 校验文件，运行一次检查。如果检查已经通过就拒绝开始，否则把 goal 发给模型。
3. **循环。** 模型每次要停下（`agent_before_settle`）且当前会话没有运行中的后台任务或待投递完成通知时，扩展就运行检查。无论结果如何，独立评审 Agent 都会分析本轮结果；它能读取工作目录，但只能修改本 goal 的验收脚本。脚本通过且评审判定完成才算达标。从第二次评审起，评审还能看到本次运行之前的判决。工作模型只跑相关的小测试，完整检查由 Pi 来跑。没通过就把失败原因、检查输出或未满足的条目交给工作模型。默认连续失败三次后暂停（`blocked`）。修好原因后用 `/goal resume` 继续。

默认在前台运行。要在后台跑，就在另一个终端或 Herdr 窗格里启动 Pi，把命令作为第一条消息：`pi "/goal start <名>"`。打印模式（`-p`）下，命令会等到 goal 结束才返回。

**怎么给已有目标换评审模型？** 在 `blocked` 状态修改该目标文件里的 `judge_model`，再执行 `/goal resume`。`goal.json` 的 `judgeModel` 只影响新建目标。

**暂停后怎么继续？** 修好原因后执行 `/goal resume`。在 `blocked` 状态，`/goal start <同名目标>` 也会恢复：重新读取文件、清零失败次数、保留已有仓库的 Git 基准。只有首次检查超时导致的暂停才会重跑首次检查。`/goal stop` 之后也能用 `/goal resume` 继续，所以运行中想改 `goal.md` 或检查脚本时，可以先停止、修改，再恢复，原有基准不变。停止后改用 `/goal start` 则是新的一次运行，会记录新的基准。

**超时怎么处理？** 脚本返回 124 后，`/goal status` 会显示 `last check: timed_out`。这是检查结果，不是判决。实现卡住就退回工作模型，脚本有误或等待时间确实不足就由评审修正，原因不明则暂停。不能放宽目标里的性能要求。没有脚本超时的命令可能一直等待，必要时查看 `check.log` 并手动中断。

**查看每一轮的过程。** 检查和评审都在对话之外运行，底栏显示当前在跑哪一步、已用多久，输入框下方同时显示当前日志的 `tail -f` 命令并在结束后清除。两者都实时写日志，`/goal start`、`/goal resume` 和 `/goal status` 也会打印路径：

```bash
tail -f /tmp/pi-goal/<会话 ID>/<名>/check.log /tmp/pi-goal/<会话 ID>/<名>/review.log
```

**怎么确认已完成？** 工作模型的最后一条回复写在 Pi 跑最终检查之前，可能还说“检查尚未通过”。检查和评审都通过后，Pi 会在这条回复下方追加一条绿色的 `✅ Goal <名> is complete`，写明检查命令、退出码、评审结论和两个日志路径；底栏也会一直显示 `✅ <名> complete`。这条消息会进入工作模型的上下文，下一轮对话时它就知道目标已完成。print 模式为了让输出仍是工作模型的回复，不当场追加，而是在该会话的下一次提问时补发同一条消息。

`check.log` 是检查命令的实时输出，最后记录退出码。`review.log` 先记录评审收到的提示，再记录它的思考、回复和工具调用，最后是判决。每轮都会覆盖这两个文件。检查失败时，工作模型会收到输出末尾和完整日志的路径。目录位于系统临时目录，不一定是 `/tmp`。

**在哪里调试？** 目录形式的目标可用 `/goal status` 查看主 Agent 的 `pi-goal-debug-*` 路径。导入或运行辅助脚本时使用这个副本，手动运行时将 `GOAL_DIR` 设为该路径。恢复目标、恢复会话或 `fix_verify` 后会重建副本；暂停、完成、停止或关闭会话时会清理。不要在里面保存工作成果。

每次标准检查都从原始目录创建独立的 `pi-goal-run-*` 副本，校验哈希后执行，结束即删除。评审修改的是原始文件，丢失临时目录不会丢失修正。如果评审结束时没有成功提交 `fix_verify`，Pi 会还原评审改过的文件。评审途中强杀 Pi 进程则可能留下改动。这不是沙箱，直接改动原始目录仍会触发暂停。

## 行为

- **工作模型不能宣布完成。** 只有评审能调用 `goal_verdict`，检查失败时不允许提交 `complete`。
- **工作模型也不能暂停 goal。** 它没有暂停或完成的工具。觉得验收脚本、评审标准或目标本身有问题，或者下一步需要越权、被外部条件卡住时，它停下来说明原因，由评审裁决。
- **评审修正有问题的验收脚本。** 提交 `fix_verify` 前，评审必须先改好 goal 目录里的文件。它不能写其他位置，也不能改 `goal.md`，因为验收标准和检查命令都在里面。Pi 重新锁定改好的文件，把工作模型退回去继续，不计失败；下次停下时执行修正后的脚本。每次启动或恢复后最多修正两次。单文件 `<名>.md` 的 goal，或检查命令直接写在 `goal.md` 里时，评审没法修正，会判 `blocked`。
- **评审判 `blocked` 时交给你处理。** goal 暂停，记录评审给出的原因，不计失败；工作模型只写报告，不再调用工具。`/goal status` 可查看原因。修好后用 `/goal resume` 重新锁定文件并继续。
- **启动前先确认脚本安全。** 首次检查在任何模型看到脚本之前就会执行。
- **锁定文件。** goal 运行期间，写 goal 目录和 `protect` 里任何路径都会被拦住；每次检查前还会比对它们的 SHA-256，往 goal 目录里新增文件也算改动。文件被改过，即使检查现在通过，goal 也会变为 blocked。锁定的路径被 Git 忽略时，`/goal start` 会提醒，因为这样它没法和 goal 一起提交。
- **状态存在会话里。** 状态和失败次数是会话条目，会跟着 `/resume`、`/fork` 和 `/tree` 走。按 Esc，或者模型调用在 Pi 重试后仍然失败（限流、余额为零），都会跳过这一次检查且不计失败，goal 保持活动。
- **每次工具调用后比对哈希。** 脚本绕过写入锁改了锁定文件，这次调用一结束 goal 就变为 blocked。
- **发布** 只是给模型的指令，扩展不强制执行。如果很重要，用项目守卫来强制。

## 限制

写入锁只匹配工具参数和命令文本。模型自己写脚本再运行、`sh -c`、用变量拼路径，都能绕过它；这时下一次停下时的哈希比对会把 goal 变为 blocked。

## 常见问题

用 `/goal status` 查看当前状态。如果是检查本身有误，在暂停期间修复，再执行 `/goal resume`。停止后不要用 `/goal start`，除非你想记录新的基准。能在主会话聊天的模型不一定支持独立评审。评审无法提交时，检查模型是否支持在 Pi 独立会话中调用工具。
