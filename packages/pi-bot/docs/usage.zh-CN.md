# 使用 Pi Bot

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md) · [包说明](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.zh-CN.md)

## 命令

在 Pi 里用 `/pi-bot …`；如果包的 `bin` 在 `PATH` 里，也可以直接用 `pi-bot …`。

| 命令 | 作用 |
|---|---|
| `install` / `uninstall` | 安装并启动 systemd 用户服务，或停掉它。账本和分支都保留 |
| `status` | 看 bot 在不在运行，以及所有没结束的任务 |
| `project add <目录> [--name 名字] [--alias 别名]… [--check 命令] [--setup 准备命令]` | 登记一个 Git 项目，再运行一次就是修改 |
| `project list` / `project remove <名字>` | 列出或移除项目 |
| `merge <任务编号>` | 合入一个等你合入的任务 |
| `serve [--home DIR] [--config FILE] [--herdr-session NAME]` | 在前台运行，只能在终端里用 |

平时在手机上跟 bot 说话。`pi-bot merge` 是给终端用的，模型不能运行它。

## 谁来定

好改的由 bot 定：画风、文案、布局、实现细节，以及 `AGENTS.md` 和代码里有答案的问题。你没提的功能它不会加，没做完的活由它退回。不好改的由你定：已经有人在用的产品怎么表现、对外接口、数据怎么存、重要依赖和花钱的事。退回 3 次仍不通过，也会转给你。

合入、推送、删除一定要你亲自操作。被拦下的推送或递归删除，在你允许后由 bot 服务执行一次。

被拦下的命令，你什么时候回答都行，隔几个小时也可以，伙伴会一直等。

## 小东西

不属于任何项目的事，例如一个网页、一段脚本，不需要 Git、worktree、检查和合入。伙伴做完汇报就完了。文件放在 `~/.pi/agent/pi-bot/files/<名字>/`，你说了放哪里就放哪里，`/tmp` 也行。手机上会列出来，网页、图片和文本点开就在 App 里看。网页里的脚本能跑，但碰不到 App，也读不到电脑上的其他文件，所以还要旁边别的文件的网页显示不全。最大 16 MB。

## 怎样才算完成

项目里的任务，伙伴说“完成”后服务先核对。没有提交、检查命令没过，都会直接退回，不叫醒 bot。

**审查。** 默认不审查，卡片上会写明。你说“找人审一下”，或者 bot 觉得改动风险大，才会要求。这时小任务没有 `reviewer` 记录会被退回，大任务在最后整体审一次。

合入在一个临时目录里进行，里面只有已提交的内容：任务分支加上最新的 `main`。检查命令在那里跑，通过后 `main` 就更新到这个提交。任务目录里没提交的内容不参与检查，也不会合入；它们会留在原处，并在任务里提示你。有冲突或检查没过，就退回给伙伴。

这个干净目录里没有被 Git 忽略的文件，例如 `node_modules` 和本地的 `.env`。检查命令要在这里跑得通，所以依赖也由它装，例如 `npm ci && npm test`。检查命令由你自己定时，也可以另给 `--setup "npm ci"`；准备命令失败时不合入，并提示你。

**检查命令从哪来。** 用 `--check` 或写在设置里，也可以让 bot 找人补一条。伙伴交来的命令会先在干净目录里试跑，你合入后才成为项目的检查命令。你自己定的它不能换。没有检查命令时，卡片上会写明。

**项目里面的仓库。** 多仓库工作区里可能有被项目忽略的仓库。那里的改动留在它们自己的分支上，任务和“看改动”里会列出来。服务不替它们跑检查，任务目录也会保留，没推送的提交不会丢。推送照样先问你。

你的 `main` 目录里有没提交的改动（新建的文件也算），或者你正在 rebase `main` 时，不会合入，真正更新 `main` 前还会再查一次。任务分支不见了也不会合入。同一个仓库的任务依次合入，用不同名字登记也一样。

## 设置

`~/.pi/agent/pi-bot.json`：

```json
{
  "bot": { "model": "openai-codex/gpt-6.3-astra", "thinking": "medium" },
  "maxPartners": 3,
  "projects": ["~/code/shop", { "dir": "~/code/admin", "aliases": ["后台"], "check": "make test" }]
}
```

`projects` 可以不写。服务启动时会登记这些目录。bot 只动登记过的项目；也可以直接跟 bot 说，或用 `project add`。新项目会建成一个空的 Git 仓库，默认和你的其他项目放在一起，也可以指定位置。

改完重新运行 `/pi-bot install`。新模型对正在用的对话也生效。伙伴用 Pi 的默认模型，除非你说“伙伴用 openai-codex/gpt-6.3-astra”。AGY 这类自带工具的模型不接只读任务和总审，因为没法保证它只看不改，这些由 bot 的模型来做。

## 定时

说一句“每天 9:00 看一下 CI，红了告诉我”就行。支持每天、每周几，以及每 N 分钟或小时。bot 会写一个检查脚本：没有输出就是没变化，不调用模型；退出码 10 表示以后不用再跑，自动关闭。关机时错过的，开机后只补跑一次。

这些脚本没人确认，所以放在 bubblewrap 沙箱里跑。所有登记过的项目都是只读的，bot、Herdr 和你的会话总线都碰不到。脚本不能合入、拉取、提交或推送。看远端有没有更新要用 `git ls-remote`，不能用 `git fetch`。网络可以用。

## 性格和偏好

`~/.pi/agent/pi-bot/workspace/` 里有三个文件归你管：`SOUL.md`（bot 是谁、怎么说话）、`USER.md`（你的偏好）、`AGENTS.md`（补充规则）。在电脑上改，或在手机的“Bot 的动态”页里改，下一句话就生效，更新时不会覆盖。说“记住……”或“以后都这样”，它会在 `USER.md` 里加一行。

## 你的其他 agent

问一句“我其他 agent 在忙什么”，bot 能看到你别的 Herdr 会话里开着哪些 agent、在哪个目录、忙不忙。它不能往里面打字。

## 文件

都在 `~/.pi/agent/pi-bot/`：`ledger.db`（任务和决定），`conversations.db`（bot 的对话），`workspace/`，`files/`，`tasks/<编号>/`（检查日志和汇报）。备份时拷走这个目录和 `pi-bot.json`。

任务的 worktree 在 `<项目>/.worktrees/<英文短名>`，分支是 `bot/<英文短名>`。伙伴开工时才创建，从本地目标分支的最新提交分出来，不会先拉远端。`.worktrees` 通过 `.git/info/exclude` 忽略，不为此提交任何东西。合入后，干净的 worktree 会删掉，分支保留。0.1.0 留下的任务还在 `~/.pi/agent/pi-bot/worktrees/`。

## 排错

| 现象 | 怎么办 |
|---|---|
| bot 没反应 | `/pi-bot status`，再看 `journalctl --user -u pi-bot -n 50` |
| 加项目时提示“不是能用的 Git 仓库” | 目录要在 Git 仓库里，并且至少有一次提交 |
| 要审查的任务总被退回 | 安装 Herdr Subagents，并确认 `reviewer` 能启动 |
| 模型额度用完 | 什么都不会丢。额度恢复后点“再试一次” |
| 任务显示“出问题了” | 伙伴停下了但没汇报。进它的终端看，或告诉 bot 怎么继续 |
| 手机显示“Bot 要更新” | 电脑上还是 0.1.0，点一下更新 |
| 提示“请先安装 bubblewrap” | 装好后运行 `/pi-bot install` 重启。没有沙箱就不跑定时 |
| 手机上看不到 bot | SSH 登录的用户要能访问 `~/.pi/agent/pi-bot/bot.sock`，`sshd` 要允许 stream-local 转发 |

伙伴只能改自己的任务分支。切到 `main`、移动 `main`、在项目自己的目录里做 Git 写操作，都会被拒绝。

只读任务和总审只有查看类工具，它们的 shell 里所有项目都是只读的。没装 bubblewrap 时，它们没有 shell。

随时可以在伙伴的终端里直接打字。它的会话不变，之后仍会正常汇报。
