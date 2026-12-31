# Using Pi Bot

[简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md) · [Package README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.md)

## Commands

Run them as `/pi-bot …` inside Pi, or as `pi-bot …` when the package's `bin` is on your `PATH`.

| Command | What it does |
|---|---|
| `install` / `uninstall` | Install and start the systemd user service, or stop it. The ledger and branches stay. |
| `status` | Show whether the bot is ready, and every unfinished task |
| `project add <dir> [--name N] [--alias A]… [--check CMD] [--setup CMD]` | Register a Git project. Run it again to change it. |
| `project list` / `project remove <name>` | List or remove projects |
| `merge <task>` | Merge a task that waits for you |
| `rules [remove <id>]` | List or remove the rules you gave |
| `serve [--home DIR] [--config FILE] [--herdr-session NAME]` | Run in the foreground. Terminal only. |

In the bot's own conversation you can type `/pending`, `/merge <task>`, `/sendback <task> <reason>` and `/decide <decision> <option or text>`. The model cannot run them.

## Who decides

The bot answers what `AGENTS.md` or the code already answers, and sends unfinished work back. You decide product behaviour, public interfaces, database structure and important dependencies. After three returns without success the task comes to you.

Merging, pushing and deleting always need your own action. A held push or recursive delete runs once, in the bot service, after you allow it.

## What counts as done

A partner's “done” is checked first. The service sends the work back without waking the bot when nothing is committed, the check command fails, or no `reviewer` run is recorded after the work started. Steps of a large task skip the review; one read-only partner reviews everything at the end.

A merge happens in a throwaway directory that holds only committed content: the task branch plus the latest `main`. The check command runs there, and `main` moves to exactly that commit. Uncommitted work in the task's directory is neither checked nor merged; it stays where it is and a note names it. A conflict or a failed check goes back to the partner.

The clean directory has no ignored files, so no `node_modules` and no local `.env`. The check has to work there, so it installs what it needs, for example `npm ci && npm test`. If you set the check yourself, you can also give a separate `--setup "npm ci"`; when that fails, the merge stops and you get a note.

**Where the check comes from.** Set it with `--check`, or leave it out. Then the first partner that changes the project looks for one in `AGENTS.md`, `package.json`, Gradle, Makefile and CI. With nothing to use it adds `scripts/check.sh`, and a verify skill if there is none, in a commit of its own. The service tries the command in a clean directory, the reviewer looks at it, and it becomes the project's check when you merge. A partner may repair it later, and the card says so. It never replaces a check you set. In a repository that is mostly someone else's work, nothing is added; the command is only remembered. Without any check the card says that only the review looked at the work.

**Repositories inside a project.** A multi-repository workspace may hold repositories that the project ignores. Work there stays on their own branches. It is listed on the task and in the changes, the service runs no check on it, and the task's directory is kept, so unpushed commits are not lost. Pushing asks you as always.

A merge is refused while your `main` checkout has uncommitted changes, new files included, or while you rebase `main`. This is checked again right before `main` moves. A missing task branch is also refused. Tasks of one repository merge one after another, whatever names it is registered under.

## Settings

`~/.pi/agent/pi-bot.json`:

```json
{
  "bot": { "model": "openai-codex/gpt-6.3-astra", "thinking": "medium" },
  "maxPartners": 3,
  "projects": ["~/code/shop", { "dir": "~/code/admin", "aliases": ["backend"], "check": "make test" }]
}
```

`projects` is optional. These directories are registered when the service starts. The bot works only in registered projects; you can also add one by telling the bot or with `project add`. A new project gets an empty Git repository next to your other projects, unless you name a place.

Run `/pi-bot install` again after a change. A new model applies to a new bot conversation; use `/model` to switch the running one. Partners use Pi's default model unless you name one, as in “use openai-codex/gpt-6.3-astra for the partner”.

## Schedules

Say “every day at 9:00 check CI and tell me when it is red”. Times can be daily, weekly, or every N minutes or hours. The bot writes a check script. No output means nothing changed, and no model is called. Exit code 10 turns the schedule off. A run missed while the computer was off is made up once.

Nobody confirms these scripts, so they run in a bubblewrap sandbox. Every registered project is read-only, and the bot, Herdr and your session bus are out of reach. A script cannot merge, pull, commit or push. To look for remote changes it uses `git ls-remote`, not `git fetch`. Network access stays on.

## Files

Everything is in `~/.pi/agent/pi-bot/`: `ledger.db` (tasks, decisions, rules), `tasks/<id>/` (check logs and reports), `worktrees/` and `home/` (the main conversation's directory). Back up this directory and `pi-bot.json`. Projects get only a `bot/<id>` branch. After a merge the clean worktree is removed and the branch stays.

## Troubleshooting

| Problem | What to do |
|---|---|
| The bot does not answer | `/pi-bot status`, then `journalctl --user -u pi-bot -n 50` |
| “不是能用的 Git 仓库” when adding a project | The directory must be in a Git repository with at least one commit |
| Every task is sent back for a missing review | Install Herdr Subagents, and check that its `reviewer` starts |
| A model limit is reached | The task stays. Choose “retry” on the card when the limit resets. |
| A task shows “未确认” | The partner stopped without a report. Open its terminal, or tell the bot how to continue. |
| “请先安装 bubblewrap” | Install it and restart with `/pi-bot install`. Schedules never run without the sandbox. |
| The phone shows no bot | `~/.pi/agent/pi-bot/bot.sock` must exist for the SSH user, and `sshd` must allow stream-local forwarding |

A partner may only change its task branch. Switching to or moving `main`, or Git writes in the project's own directory, are refused.

A read-only task and the final reviewer get only reading tools and a shell in which every project is read-only. Without bubblewrap they have no shell.

You can type into a partner's terminal at any time. It keeps its session and still reports.
