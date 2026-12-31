# 使用 Pi Bot

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md) · [包说明](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.zh-CN.md)

## 命令

在 Pi 里用 `/pi-bot …`；如果包的 `bin` 在 `PATH` 里，也可以直接用 `pi-bot …`。

| 命令 | 作用 |
|---|---|
| `install` / `uninstall` | 安装并启动 systemd 用户服务，或停掉它。账本和分支都保留 |
| `status` | 看 bot 是否就绪，以及所有没结束的任务 |
| `project add <目录> [--name 名字] [--alias 别名]… [--check 命令] [--setup 准备命令]` | 登记一个 Git 项目，再运行一次就是修改 |
| `project list` / `project remove <名字>` | 列出或移除项目 |
| `merge <任务编号>` | 合入一个等你合入的任务 |
| `rules [remove <编号>]` | 看或删你定过的规则 |
| `serve [--home DIR] [--config FILE] [--herdr-session NAME]` | 在前台运行，只能在终端里用 |

在 bot 的主对话里还可以输入 `/pending`、`/merge <任务>`、`/sendback <任务> <哪里不对>`、`/decide <决定> <选项或你的话>`。模型不能运行它们。

## 谁来定

`AGENTS.md` 和代码里有答案的问题由 bot 回答，没做完的活由 bot 退回。产品行为、对外接口、数据库结构、重要依赖由你定。退回 3 次仍不通过，也会转给你。

合入、推送、删除一定要你亲自操作。被拦下的推送或递归删除，在你允许后由 bot 服务执行一次。

## 怎样才算完成

伙伴说“完成”后，服务先核对。没有提交、检查命令没过、开工后没有 `reviewer` 审查记录，都会直接退回，不叫醒 bot。大任务的单个步骤不要求审查，最后由一个只读伙伴总审。

合入在一个临时目录里进行，里面只有已提交的内容：任务分支加上最新的 `main`。检查命令在那里跑，通过后 `main` 就更新到这个提交。任务目录里没提交的内容不参与检查，也不会合入；它们会留在原处，并在任务里提示你。有冲突或检查没过，就退回给伙伴。

这个干净目录里没有被 Git 忽略的文件，例如 `node_modules` 和本地的 `.env`。检查命令要在这里跑得通，所以依赖也由它装，例如 `npm ci && npm test`。检查命令由你自己定时，也可以另给 `--setup "npm ci"`；准备命令失败时不合入，并提示你。

**检查命令从哪来。** 可以用 `--check` 自己定，也可以不管。不管的话，第一个改这个项目的伙伴会在 `AGENTS.md`、`package.json`、Gradle、Makefile 和 CI 里找现成的；没有就补 `scripts/check.sh`，缺 verify skill 也一起补，单独放一个提交。服务在干净目录里试跑，reviewer 也会看，你合入后它就成为项目的检查命令。以后伙伴可以修它，卡片上会写明；你自己定的它不能换。主要是别人在维护的仓库里不加文件，只记住命令。实在没有检查时，卡片会写明只靠审查。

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

改完重新运行 `/pi-bot install`。新模型对新开的 bot 对话生效；要让正在用的对话立刻换，在它的终端里用 `/model`。伙伴用 Pi 的默认模型，除非你说“伙伴用 openai-codex/gpt-6.3-astra”。

## 定时

说一句“每天 9:00 看一下 CI，红了告诉我”就行。支持每天、每周几，以及每 N 分钟或小时。bot 会写一个检查脚本：没有输出就是没变化，不调用模型；退出码 10 表示以后不用再跑，自动关闭。关机时错过的，开机后只补跑一次。

这些脚本没人确认，所以放在 bubblewrap 沙箱里跑。所有登记过的项目都是只读的，bot、Herdr 和你的会话总线都碰不到。脚本不能合入、拉取、提交或推送。看远端有没有更新要用 `git ls-remote`，不能用 `git fetch`。网络可以用。

## 文件

都在 `~/.pi/agent/pi-bot/`：`ledger.db`（任务、决定、规则），`tasks/<编号>/`（检查日志和汇报），`worktrees/`，`home/`（主对话的目录）。备份时拷走这个目录和 `pi-bot.json`。项目仓库里只多一个 `bot/<编号>` 分支。合入后，干净的 worktree 会删掉，分支保留。

## 排错

| 现象 | 怎么办 |
|---|---|
| bot 没反应 | `/pi-bot status`，再看 `journalctl --user -u pi-bot -n 50` |
| 加项目时提示“不是能用的 Git 仓库” | 目录要在 Git 仓库里，并且至少有一次提交 |
| 每个任务都因“没有审查”被退回 | 安装 Herdr Subagents，并确认 `reviewer` 能启动 |
| 模型额度用完 | 任务会留着。额度恢复后，在卡片上选“再试一次” |
| 任务显示“未确认” | 伙伴停下了但没汇报。进它的终端看，或告诉 bot 怎么继续 |
| 提示“请先安装 bubblewrap” | 装好后运行 `/pi-bot install` 重启。没有沙箱就不跑定时 |
| 手机上看不到 bot | SSH 登录的用户要能访问 `~/.pi/agent/pi-bot/bot.sock`，`sshd` 要允许 stream-local 转发 |

伙伴只能改自己的任务分支。切到 `main`、移动 `main`、在项目自己的目录里做 Git 写操作，都会被拒绝。

只读任务和总审只有查看类工具，它们的 shell 里所有项目都是只读的。没装 bubblewrap 时，它们没有 shell。

随时可以在伙伴的终端里直接打字。它的会话不变，之后仍会正常汇报。
