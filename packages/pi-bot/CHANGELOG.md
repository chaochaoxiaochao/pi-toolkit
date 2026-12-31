# Changelog

## 2026-12-31 - v0.2.0

- Pi Bot 0.2 on pi-durable with persona files, swipe-to-delete and openai-cache-12h, ACP startup model fix and supervisor mode, Goal live log widget and background-job check deferral
- **Breaking:** the bot runs inside the service on pi-durable and has no terminal any more. Talk to it in Heeler for Android; `/pending`, `/merge`, `/sendback` and `/decide` in its terminal are gone, and `pi-bot merge` stays. Update the app together with this version.
- Require Pi 1.11 and Node.js 22.19.
- Coming from 0.1.0: tasks, decisions, schedules and task directories stay, and rules move to `USER.md`. The conversation starts afresh; old session files stay on disk.
- A crash in the middle of an answer loses and repeats nothing. After a model error, tap once to try again.
- Do small things that belong to no project right away, in the bot's own directory or where you say, and open the resulting page, picture or text on the phone.
- Work with AGY models through Pi ACP 0.2.0: they report and ask, and their pushes and deletes wait for you.
- Take the user's three files `SOUL.md`, `USER.md` and `AGENTS.md` into account from the next sentence. The phone can change them.
- One table decides how a task moves between states, and the service gives the phone its names, colours, faces and notices.
- Tell partners only what is wanted. A review happens when you ask or the change is risky, a check is added when you ask, and the card says what nobody checked.
- Put worktrees in `<project>/.worktrees/<short-name>` on branch `bot/<short-name>`.
- See the agents in your other Herdr sessions, without touching them.
- Decide what is easy to change later, such as style or wording, without asking you, also when a partner asks. Only what is hard to undo reaches you.
- Start a partner's work only once it has the model it should use. A model error reads as what to do about it; the provider's own words are in the service log.
- Do not send a partner back to a command you refused.
- Extend `openai/gpt-6*` prompt cache TTL from `30m` to `12h` when `PI_CACHE_RETENTION=long`, matching `openai-cache-12h`.

## 2026-12-31 - v0.1.0

- add Pi Bot, one bot that dispatches work to visible Pi partners and asks only when you must decide
- Add the bot service: ledger, dispatch, ordered steps, questions, checks, review lookup, merge queue, schedules and recovery after a restart.
- Tell the phone what each working partner does right now, for example that tests run or which file changes.
- Add the bot and partner extensions, `/pi-bot`, `/pending`, `/merge`, `/sendback` and `/decide`.
- Run schedule scripts in a bubblewrap sandbox: projects are read-only and the merge interface is out of reach.
- Give read-only partners and the final reviewer a sandboxed shell and reading tools only.
- Merge one task at a time per repository, and check the request and the `main` checkout again right before the branch moves.
- Check and merge in a throwaway checkout of committed content, with an optional `--setup` command per project, and refuse partner commands that touch `main`.
- Work only in projects on your list. Add one by telling the bot, in the settings file or with `project add`; the bot can also start a new one.
- Let the first partner of a project find or add its check command and verify skill, and try the command in a clean directory before using it.
- Show work in repositories inside a project, and keep their directories after a merge. Linked worktrees in your `main` checkout no longer block a merge.
- Add the phone protocol on `bot.sock`, used by Heeler for Android.
