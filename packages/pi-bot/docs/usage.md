# Using Pi Bot

[简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.zh-CN.md) · [Package README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.md)

## Commands

Run them as `/pi-bot …` inside Pi, or as `pi-bot …` when the package's `bin` is on your `PATH`.

| Command | What it does |
|---|---|
| `install` / `uninstall` | Install and start the systemd user service, or stop it. The ledger and branches stay. |
| `status` | Show whether the bot runs, and every unfinished task |
| `project add <dir> [--name N] [--alias A]… [--check CMD] [--setup CMD]` | Register a Git project. Run it again to change it. |
| `project list` / `project remove <name>` | List or remove projects |
| `merge <task>` | Merge a task that waits for you |
| `serve [--home DIR] [--config FILE] [--herdr-session NAME]` | Run in the foreground. Terminal only. |

You talk to the bot on the phone. `pi-bot merge` is there for the terminal; the model cannot run it.

## Who decides

The bot decides what is easy to change later: style, wording, layout, implementation details, and whatever `AGENTS.md` or the code already answers. It adds no features you did not ask for, and sends unfinished work back. You decide what is hard to undo: how a product that people already use behaves, public interfaces, how data is stored, important dependencies and costs. After three returns without success the task comes to you.

Merging, pushing and deleting always need your own action. A held push or recursive delete runs once, in the bot service, after you allow it.

Answer a held command whenever you like, also hours later. The partner waits.

## Small things

Work that belongs to no project, such as a web page or a script, needs no Git, worktree, check or merge. The partner makes it and reports, and it is done. Files go to `~/.pi/agent/pi-bot/files/<name>/`, or where you say, for example `/tmp`. The phone lists them and opens a page, picture or text in the app. A page's scripts run, but it cannot reach the app or other files on the computer, so a page that needs separate files next to it is not shown completely. At most 16 MB.

## What counts as done

In a project, a partner's “done” is checked first. The service sends the work back without waking the bot when nothing is committed or the check command fails.

**Review.** Nobody reviews by default, and the card says so. Ask for it (“have it reviewed”), or the bot asks for it when a change is risky. Then a small task without a recorded `reviewer` run goes back, and a large one is reviewed as a whole at the end.

A merge happens in a throwaway directory that holds only committed content: the task branch plus the latest `main`. The check command runs there, and `main` moves to exactly that commit. Uncommitted work in the task's directory is neither checked nor merged; it stays where it is and a note names it. A conflict or a failed check goes back to the partner.

The clean directory has no ignored files, so no `node_modules` and no local `.env`. The check has to work there, so it installs what it needs, for example `npm ci && npm test`. If you set the check yourself, you can also give a separate `--setup "npm ci"`; when that fails, the merge stops and you get a note.

**Where the check comes from.** Set it with `--check` or in the settings, or tell the bot to have one added. A command that a partner brings is tried in a clean directory first and becomes the project's check when you merge. It never replaces one you set. Without a check the card says so.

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

Run `/pi-bot install` again after a change. A new model applies to the running conversation too. Partners use Pi's default model unless you name one, as in “use openai-codex/gpt-6.3-astra for the partner”. A model that brings its own tools, such as AGY, gets no read-only task and no final review: nobody can hold it to reading. The bot's model does those.

## Schedules

Say “every day at 9:00 check CI and tell me when it is red”. Times can be daily, weekly, or every N minutes or hours. The bot writes a check script. No output means nothing changed, and no model is called. Exit code 10 turns the schedule off. A run missed while the computer was off is made up once.

Nobody confirms these scripts, so they run in a bubblewrap sandbox. Every registered project is read-only, and the bot, Herdr and your session bus are out of reach. A script cannot merge, pull, commit or push. To look for remote changes it uses `git ls-remote`, not `git fetch`. Network access stays on.

## Personality and preferences

Three files in `~/.pi/agent/pi-bot/workspace/` belong to you: `SOUL.md` (who the bot is and how it talks), `USER.md` (what you like) and `AGENTS.md` (extra rules). Change them on the computer or on the phone, under the bot's activity page. A change counts from your next sentence. An update never overwrites them. “Remember …” and “always do it like this” add a line to `USER.md`.

## Other agents

Ask “what are my other agents doing?”. The bot sees which agents run in your other Herdr sessions, where, and whether they are busy. It cannot type into them.

## Files

Everything is in `~/.pi/agent/pi-bot/`: `ledger.db` (tasks and decisions), `conversations.db` (the bot's conversations), `workspace/`, `files/` and `tasks/<id>/` (check logs and reports). Back up this directory and `pi-bot.json`.

A task's worktree is `<project>/.worktrees/<short-name>` on branch `bot/<short-name>`. It is made when the partner starts, from the latest local commit of the branch it merges into. The bot does not fetch first. `.worktrees` is ignored through `.git/info/exclude`, so nothing is committed for it. After a merge the clean worktree is removed and the branch stays. Tasks from 0.1.0 stay in `~/.pi/agent/pi-bot/worktrees/`.

## Troubleshooting

| Problem | What to do |
|---|---|
| The bot does not answer | `/pi-bot status`, then `journalctl --user -u pi-bot -n 50` |
| “不是能用的 Git 仓库” when adding a project | The directory must be in a Git repository with at least one commit |
| A reviewed task is always sent back | Install Herdr Subagents, and check that its `reviewer` starts |
| A model limit is reached | Nothing is lost. Tap “再试一次” when the limit resets. |
| A task shows “出问题了” | The partner stopped without a report. Open its terminal, or tell the bot how to continue. |
| The phone says “Bot 要更新” | The computer still runs 0.1.0. Tap it to update. |
| “请先安装 bubblewrap” | Install it and restart with `/pi-bot install`. Schedules never run without the sandbox. |
| The phone shows no bot | `~/.pi/agent/pi-bot/bot.sock` must exist for the SSH user, and `sshd` must allow stream-local forwarding |

A partner may only change its task branch. Switching to or moving `main`, or Git writes in the project's own directory, are refused.

A read-only task and the final reviewer get only reading tools and a shell in which every project is read-only. Without bubblewrap they have no shell.

You can type into a partner's terminal at any time. It keeps its session and still reports.
