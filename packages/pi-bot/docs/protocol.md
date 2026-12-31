# 手机接口

`~/.pi/agent/pi-bot/bot.sock` 是权限 0600 的 unix socket，每行一个 JSON-RPC 2.0 消息。手机用 SSH 的 stream-local 转发连接。一条连接可以发多个请求。

| 方法 | 参数 | 结果 |
|---|---|---|
| `bot.main` | | `{sessionFile, paneId, herdrSession}`，没就绪时前两项为 null |
| `bot.overview` | | 列表页要的全部数据：`{version, projects, tasks, decisions, schedules, ready, busy, last, herdrSession, seq, chat}` |
| `chat.list` | `{task?}` | 主对话或任务对话的消息：`{messages, forwards, busy}` |
| `chat.send` | `{text, key}` | 对主对话说话。同一个 `key` 只送一次，断线后可以放心重试 |
| `project.add`、`project.list`、`project.remove` | `{name, dir, aliases?, check?, setup?}` 等 | 管理项目 |
| `task.list`、`task.get` | `{id}` | 任务 |
| `task.message` | `{id, text, key?}` | 送给负责该任务的对话 |
| `task.merge` | `{id, report?}` | 排队合入，重复调用不会合第二次。`report` 是用户看到的那次汇报的编号，已有更新的汇报时拒绝 |
| `task.sendBack` | `{id, reason, report?}` | 退回，`report` 同上 |
| `task.stop` | `{id}` 或 `{all: true}` | 停下，分支保留 |
| `task.open` | `{id}` | 重新打开伙伴的终端，返回带 `paneId` 的任务 |
| `task.diff` | `{id}` | `{diff, truncated}`，最多 1 MB |
| `decision.list`、`decision.answer`、`decision.overturn` | `{status?}`、`{id, option?, text?, always?}`、`{id, text}` | 决定 |
| `rule.list`、`rule.remove` | `{id}` | 规则 |
| `schedule.list`、`schedule.toggle` | `{id, enabled}` | 定时 |
| `events.watch` | `{since?}` | 先返回 `{cursor}`，再持续推送 `event`；`since` 之后的先补发 |
| `events.wait` | `{since, chat, ms?}` | 有变化或超时后返回 `{seq, chat}`，给一次只发一个请求的客户端用 |

事件是 `{seq, type, taskId?, decisionId?, …}`。`type` 有 `task`、`decision`、`forwarded`、`schedule`、`project`、`rule`。事件只说明哪里变了，内容要重新读。

错误码：`-32601` 没有这个方法，`-32602` 参数不对，`-32000` 现在不能这样做，`message` 是可以直接给用户看的原因。

`agents.sock` 只给 bot 服务自己启动的 Pi 会话用，每个会话有自己的随机令牌。
