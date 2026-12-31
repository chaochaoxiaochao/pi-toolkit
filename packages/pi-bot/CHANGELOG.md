# Changelog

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
