# 手机接口

`~/.pi/agent/pi-bot/bot.sock` 是权限 0600 的 unix socket，每行一个 JSON-RPC 2.0 消息。手机用 SSH 的 stream-local 转发连接。一条连接可以发多个请求。

| 方法 | 参数 | 结果 |
|---|---|---|
| `bot.main` | | `{ready, conversation, herdrSession}` |
| `bot.overview` | | 列表页要的全部数据：`{version, projects, tasks, decisions, waiting, line, mood, schedules, ready, busy, last, herdrSession, seq, chat}` |
| `chat.list` | `{task?}` | 主对话或任务对话的消息：`{messages, forwards, busy}` |
| `chat.send` | `{text, key}` | 对主对话说话。同一个 `key` 只送一次，断线后可以放心重试 |
| `chat.retry` | | 模型报错后再试一次，不用重说 |
| `persona.list`、`persona.save` | `{name, text, before?}` | 三个性格文件。给了 `before` 而电脑上的内容已经变了时拒绝保存 |
| `project.add`、`project.list`、`project.remove` | `{name, dir, aliases?, check?, setup?}` 等 | 管理项目 |
| `task.list`、`task.get` | `{id}` | 任务 |
| `task.message` | `{id, text, key?}` | 送给负责该任务的对话 |
| `task.merge` | `{id, report?}` | 排队合入，重复调用不会合第二次。`report` 是用户看到的那次汇报的编号，已有更新的汇报时拒绝 |
| `task.sendBack` | `{id, reason, report?}` | 退回，`report` 同上 |
| `task.stop` | `{id}` 或 `{all: true}` | 停下，做过的改动保留 |
| `task.open` | `{id}` | 重新打开伙伴的终端，返回带 `paneId` 的任务 |
| `task.diff` | `{id}` | `{diff, truncated}`，最多 1 MB |
| `decision.list`、`decision.answer`、`decision.overturn` | `{status?}`、`{id, option?, text?, always?}`、`{id, text}` | 决定 |
| `schedule.list`、`schedule.toggle` | `{id, enabled}` | 定时 |
| `events.watch` | `{since?}` | 先返回 `{cursor}`，再持续推送 `event`；`since` 之后的先补发 |
| `events.wait` | `{since, chat, ms?}` | 有变化或超时后返回 `{seq, chat}`，给一次只发一个请求的客户端用 |

事件是 `{seq, type, taskId?, decisionId?, …}`。`type` 有 `task`、`decision`、`forwarded`、`schedule`、`project`。事件只说明哪里变了，内容要重新读。

错误码：`-32601` 没有这个方法，`-32602` 参数不对，`-32000` 现在不能这样做，`message` 是可以直接给用户看的原因。

## 显示

手机不自己推算，只显示服务给的内容：

- `task.view`：`name`、`tone`（颜色）、`face`（表情）、`words`（现在怎样）、`notes`（没人查过的事）、`track`（进度条）、`card`（要不要合入卡片）、`outcome`（对话里留下的那一行）、`terminal`（终端能不能打开）、`live`。
- `waiting`：等用户处理的事，通知直接用它的 `title` 和 `text`。`key` 不变就是同一件事。
- `line` 和 `mood`：状态行，和服务能判断的表情。断线、刚发出、正在打字由手机自己决定，优先级更高。

没有 `waiting` 的是 0.1.0，手机只提示更新。

`agents.sock` 只给服务自己启动的伙伴用，每个伙伴有自己的随机令牌。
