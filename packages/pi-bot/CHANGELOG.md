# Changelog

## Unreleased

- Add the bot service: ledger, dispatch, ordered steps, questions, checks, review lookup, merge queue, schedules and recovery after a restart.
- Add the bot and partner extensions, `/pi-bot`, `/pending`, `/merge`, `/sendback` and `/decide`.
- Run schedule scripts in a bubblewrap sandbox: projects are read-only and the merge interface is out of reach.
- Add the phone protocol on `bot.sock`, used by Heeler for Android.
