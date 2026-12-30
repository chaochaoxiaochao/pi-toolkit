# 使用 Pi Bot

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md) · [包说明](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.zh-CN.md)

## 命令

在 Pi 里用 `/pi-bot …`；如果包的 `bin` 在 `PATH` 里，也可以直接用 `pi-bot …`。

| 命令 | 作用 |
|---|---|
| `install` / `uninstall` | 安装并启动 systemd 用户服务，或停掉它。账本和分支都保留 |
| `status` | 看 bot 是否就绪，以及所有没结束的任务 |
| `project add <目录> [--name 名字] [--alias 别名]… [--check 命令]` | 登记一个 Git 项目，再运行一次就是修改 |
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

合入时先把最新的 `main` 并进任务分支，再重跑检查。你的 `main` 目录里有没提交的改动时不会合入，新建的文件也算，真正更新分支前还会再查一次。检查前后还会确认任务目录就在任务分支上、没有未提交的内容，这样检查过的提交就是合入的提交。不符合就结束这次合入，并写明要处理什么。同一个仓库的任务依次合入，用不同名字登记也一样。

## 设置

`~/.pi/agent/pi-bot.json`：

```json
{
  "bot": { "model": "openai-codex/gpt-6.3-astra", "thinking": "medium" },
  "maxPartners": 3
}
```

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
