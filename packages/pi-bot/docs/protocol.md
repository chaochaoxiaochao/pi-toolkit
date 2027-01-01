# 手机接口

`~/.pi/agent/pi-bot/bot.sock` 是权限 0600 的 unix socket，每行一个 JSON-RPC 2.0 消息。手机用 SSH 的 stream-local 转发连接。一条连接可以发多个请求。

现在的协议编号是 `3`，在 `bot.main` 和 `bot.overview` 里。编号不同就不要再调别的方法，只提示更新较旧的那一边。

会改东西的方法都可以带 `key`。同一个 `key` 只生效一次，再发不会报错，所以断线后可以放心重试。

| 方法 | 参数 | 作用 |
|---|---|---|
| `bot.main` | | `{ready, protocol, herdrSession}` |
| `bot.overview` | | 各页面要的数据：`{protocol, version, now, tasks, decisions, cards, waiting, line, mood, busy, answering, last, schedules, projects, herdrSession, seq, chat}` |
| `chat.list` | | 主对话：`{messages, routes, busy}` |
| `chat.list` | `{task}` | 任务页：`{task, versions, log, talk, helpers}`。`task` 是它最新一版的编号，`talk` 见下 |
| `chat.send` | `{text, key, project?}` | 对 bot 说话。文字和唯一一张卡片的唯一一个选项完全相同时，就是选它 |
| `chat.stop` | | 停止 bot 正在说的回答，不影响任务 |
| `chat.retry` | `{id}` | 模型报错没处理的那句，再处理一次 |
| `chat.move` | `{message, from?, task?}` | 把一句话改到另一件任务；不给 `task` 就是新的事。分成几件的话要给 `from` |
| `task.message` | `{id, text}` | 直达任务的 Agent，不会当成提问的答案。已结束的任务会在原来的会话里接着做，返回新的编号 |
| `task.merge`、`task.sendBack` | `{id, report?}`、`{id, reason, report?}` | 合入或退回。`report` 是用户看到的那次汇报，已有更新的就拒绝 |
| `task.stop` | `{id}`、`{ids}` 或 `{all: true}` | 停下，改动保留。`ids` 是用户确认时看到的那几件，之后新开的不受影响 |
| `task.session` | `{id, action}` | `compact` 整理会话，`new` 换一段新会话 |
| `task.open`、`task.diff`、`task.get`、`task.list`、`task.delete` | `{id}` | 打开终端（结束的也行，关掉的会用原会话重开，返回 `task`）、看改动、读任务、关掉已结束任务的终端并删掉记录 |
| `decision.answer` | `{id, option?, text?}` | 回答卡片 |
| `decision.change` | `{id, option?, text?}` | Agent 还在做时改答案，`change` 为真才行 |
| `memory.undo`、`memory.forget` | `{id}`、`{text, project?}` | 撤回刚记住的，删掉一条 |
| `model.list` | | 登录过的模型 `models`（`model`、`name`、`provider`、`levels`、`own`），和现在选的 `bot`、`tasks`（`null` 是跟随 Pi）、`pi`。`own` 的不能当 Bot |
| `model.set` | `{of, model, thinking}` | `of` 是 `bot`（下一句起）、`tasks`（以后新派的，`model: null` 跟随 Pi）或任务编号（在做的话，这一轮完了才换） |
| `bot.limits` | `{auto?, rest?, minutes?}` | 主对话什么时候自动整理，返回和 `bot.context` 一样。`minutes` 是 0 就不管闲置 |
| `bot.context`、`bot.compact`、`bot.new` | | 主对话用了多少：`{percent, tokens, limit, auto, most, rest, parts, summary}`。`most` 是 `auto` 在这个模型上最大能设多少。`tokens` 以模型返回的用量为准，`parts`（`rules`、`summary`、`chat`、`tasks`）是估算，到 `auto` 开始自动整理，闲置 `rest.minutes` 分钟且超过 `rest.tokens` 也会；马上整理；开新会话，任务、项目、记住的事和聊天记录都留着 |
| `persona.list`、`persona.save`、`persona.tone` | | 三个文件、说话方式和记住的事；保存时带 `before`，电脑上改过就拒绝 |
| `project.list`、`project.get`、`project.add`、`project.remove` | `{name, …}` | 项目。`project.get` 还有 `memory` 和 `AGENTS.md` 里的 `rules` |
| `schedule.list`、`schedule.toggle`、`schedule.delete` | `{id, …}` | 定时 |
| `events.watch` | `{since?}` | 先返回 `{cursor}`，再持续推送 `event` |
| `events.wait` | `{since, chat, ms?}` | 有变化或超时后返回 `{seq, chat}` |

事件只说明哪里变了，内容要重新读。错误码：`-32601` 没有这个方法，`-32602` 参数不对，`-32000` 现在不能这样做，`message` 可以直接给用户看。

## 显示

手机不自己推算，只显示服务给的内容：

- `task.view`：`name`、`tone`（颜色）、`live`、`words`（现在怎样）、`plan`（每步的名字和状态：`done`、`now`、`wait` 或空）、`terminal`（开始过，能打开终端）。任务还有 `model`、`modelName`、`thinking`，等着换的在 `nextModel`；Bot 自己的在 `bot.overview` 的 `model`。
- `talk`：Bot 和这件任务的 Agent 来回说的，按时间排。`side` 是谁说的：`bot`、`user`、`agent`、`event`。`kind`：`dispatch`、`return`、`note`（`full` 是发出去的原文）、`pass`（`reason` 是 Bot 核对后写的理由，可能为空）、`user`、`event`、`agent`、`plan`（`steps`、`step`、`note`，`step` 等于步数就是全做完了，`how` 是 `new`、`step` 或 `changed`）、`ask`（`decision`）、`report`（`report`、`checking`，给用户看过的还有 `card`）。答案在提问的卡片上，不另出一条。
- `task.clock`：`{worked, since}`，毫秒。`since` 有值才在走；等用户时不走。
- `decisions`：`kind` 是 `choice`、`confirm`、`push` 或 `memory`；`type` 是 `stop`、`which`、`error`、`limit`、`judge`，Agent 自己问的没有 `type`。`closed` 表示没等到回答就不用答了。
- `cards`：做完的结果。`kind` 是 `merge` 或 `done`，`outcome` 是 `merged`、`again`、`stopped` 或空。
- `routes`：用户的每句话算在哪件任务里，`how` 是 `continue` 或 `new`。
- 没得到回答的那条用户消息带 `error`，之后别的回答成功也还在。
- `waiting`：等用户处理的事，通知用它的 `title` 和 `text`。`key` 不变就是同一件事。
- `mood`：`think`、`ask`、`busy`、`idle`。断线和刚做完由手机自己决定。

`agents.sock` 只给服务自己启动的伙伴用，每个伙伴有自己的随机令牌。
