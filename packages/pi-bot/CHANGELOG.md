# Changelog

## Unreleased

- Add the bot service: ledger, dispatch, ordered steps, questions, checks, review lookup, merge queue, schedules and recovery after a restart.
- Tell the phone what each working partner does right now, for example which command runs.
- Add the bot and partner extensions, `/pi-bot`, `/pending`, `/merge`, `/sendback` and `/decide`.
- Run schedule scripts in a bubblewrap sandbox: projects are read-only and the merge interface is out of reach.
- Give read-only partners and the final reviewer a sandboxed shell and reading tools only.
- Merge one task at a time per repository, and check the request and the `main` checkout again right before the branch moves.
- Check and merge in a throwaway checkout of committed content, with an optional `--setup` command per project, and refuse partner commands that touch `main`.
- Add the phone protocol on `bot.sock`, used by Heeler for Android.
