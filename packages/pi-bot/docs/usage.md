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

## What your words are about

The bot decides whether a sentence goes on with a task or starts a new one: the same thing goes on, another thing is new, also in the same project. When it cannot tell, a card asks. Your words then go straight to the agent of that task. They never answer an open question of the agent; you do that on its card, or by typing exactly what one choice says. Moving a sentence to another task takes it back from the first one; if that agent has read it already, it is told to undo it.

A finished or stopped task goes on in the same session and terminal, and stays one thing on the phone. A project task keeps its directory too: after a merge it gets a new branch from the latest main, after a stop it goes on with the changes that were there. Only “换新会话”, another model or another directory opens another terminal.

**Stopping.** Only what you name is stopped. The service checks your own words, not what the model thinks: “stop”, “the second one” or “that one” stop nothing while several tasks are live, and a card asks which. Changes are kept.

## Who decides

An agent decides what is easy to change later: style, wording, layout, names, implementation details, and whatever `AGENTS.md` or the code already answers. It adds nothing you did not ask for. It asks you what is hard to undo: how something that people already use behaves, public interfaces, how data is stored, and costs. You can change an answer while the agent is still at it. After three returns without success the task comes to you.

Merging, pushing and deleting always need your tap. A merge pushes nothing: when the repository has a remote, a card of its own asks afterwards. A held push, recursive delete or write through `gh api` runs once, in the bot service, after you allow it. This stops mistakes; it is not a sandbox.

Answer a held command whenever you like, also hours later. The agent waits.

## Small things

Work that belongs to no project, such as a web page or a script, needs no Git, worktree, check or merge. The partner makes it and reports, and it is done. Files go to `~/.pi/agent/pi-bot/files/<name>/`, or where you say, for example `/tmp`. The phone lists them and opens a page, picture or text in the app. A page's scripts run, but it cannot reach the app or other files on the computer, so a page that needs separate files next to it is not shown completely. At most 16 MB.

## What counts as done

In a project, a partner's “done” is checked first. The service sends the work back without waking the bot when nothing is committed or the check command fails.

**Review.** Nobody reviews by default, and the card says so. Ask for it (“have it reviewed”), or the bot asks for it when a change is risky. Then a report without a recorded `reviewer` run goes back.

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

Run `/pi-bot install` again after a change. A new model applies to the running conversation too. Partners use Pi's default model unless you name one, as in “use openai-codex/gpt-6.3-astra for the partner”. Read-only tasks follow the same rule. For those AGY needs a current `pi-acp`: it gets tools to read, search and list files and no shell, so it cannot look at Git history. Choose another model for a task that needs that.

## Schedules

Say “every day at 9:00 check CI and tell me when it is red”. Times can be daily, weekly, or every N minutes or hours. The bot writes a check script. No output means nothing changed, and no model is called. Exit code 10 turns the schedule off. A run missed while the computer was off is made up once.

Nobody confirms these scripts, so they run in a bubblewrap sandbox. Every registered project is read-only, and the bot, Herdr and your session bus are out of reach. A script cannot merge, pull, commit or push. To look for remote changes it uses `git ls-remote`, not `git fetch`. Network access stays on.

## Personality and preferences

Three files in `~/.pi/agent/pi-bot/workspace/` belong to you: `SOUL.md` (who the bot is and how it talks), `USER.md` (what you like) and `AGENTS.md` (extra rules). Change them on the computer or on the phone, behind the name Bot. A change counts from your next sentence. An update never overwrites them. “Remember …” and “always do it like this” add a line to `USER.md`, or to the memory of one project when it is about that project. Every agent gets the lines of `USER.md`; only the agents of a project get its memory. Rules that belong to the code are better kept in the project's own `AGENTS.md`.

## Conversations

Your conversation with the bot is one. It sums itself up at about 30,000 tokens, and after an hour of silence once it is over 20,000. Behind the name Bot, “聊天的上下文” shows how full it is and with what, and the summary; there you can sum it up at once, start a new conversation, or change these numbers. Tasks, projects and what the bot remembers stay, and what was said stays readable. Every task has a session of its own, which goes on days later and sums itself up as well. Under “⋯” on its page you can start a fresh one that gets the goal, your decisions and the result. When a task is done its terminal stays. It takes no place from work, and the five used last are kept. An older one, a stopped one or one you closed opens again with its session when you tap `>_`. On the phone the terminal of a finished task is only to look at; say on its page what to change. The bot does not notice what you type into it on the computer. The directory of a merged task is removed once its terminal is closed.

## Other agents

Ask “what are my other agents doing?”. The bot sees which agents run in your other Herdr sessions, where, and whether they are busy. It cannot type into them.

## Files

Everything is in `~/.pi/agent/pi-bot/`: `ledger.db` (tasks and decisions), `conversations.db` (the bot's conversation), `workspace/`, `files/` and `tasks/<id>/` (check logs and reports). Back up this directory and `pi-bot.json`.

A task's worktree is `<project>/.worktrees/<short-name>` on branch `bot/<short-name>`. It is made when the partner starts, from the latest local commit of the branch it merges into. The bot does not fetch first. `.worktrees` is ignored through `.git/info/exclude`, so nothing is committed for it. After a merge the clean worktree is removed and the branch stays. `backup-0.2/` holds the tasks and conversations from before the update; nothing reads it any more, and you may delete it.

## Troubleshooting

| Problem | What to do |
|---|---|
| The bot does not answer | `/pi-bot status`, then `journalctl --user -u pi-bot -n 50` |
| “不是能用的 Git 仓库” when adding a project | The directory must be in a Git repository with at least one commit |
| A reviewed task is always sent back | Install Herdr Subagents, and check that its `reviewer` starts |
| A model limit is reached | Nothing is lost. Tap “再试一次” when the limit resets. |
| A task shows “卡住了” | The partner stopped without a report. Open its terminal, or tell the bot how to continue. |
| The phone says “Bot 要更新” | The app is newer than the service. Tap it to update. |
| “请先安装 bubblewrap” | Install it and restart with `/pi-bot install`. Schedules never run without the sandbox. |
| The phone shows no bot | `~/.pi/agent/pi-bot/bot.sock` must exist for the SSH user, and `sshd` must allow stream-local forwarding |

A partner may only change its task branch. Switching to or moving `main`, or Git writes in the project's own directory, are refused.

A read-only task gets only reading tools and a shell in which every project is read-only. Without bubblewrap it has no shell.

You can type into a partner's terminal at any time while its task is not over. It keeps its session and still reports.

## Looking back

Type `/skill:bot-retro` in any Pi on the computer, with `--days 7` or the name of a task if you like. It only reads what is stored here, counts which tasks were sent back, asked a lot, were mixed up or got stuck, reads the worst ones and proposes changes to prompts and tools. It changes them only when you say so. Deleted tasks are not there. The service keeps every version of its prompts in `~/.pi/agent/pi-bot/prompts/`, so that before and after can be compared.
