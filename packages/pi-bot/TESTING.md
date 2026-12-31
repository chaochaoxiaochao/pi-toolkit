# Testing Pi Bot

Run from the repository root:

```bash
npm --prefix packages/pi-bot test
npm --prefix packages/pi-bot run load-test
node scripts/pack-package.mjs ./packages/pi-bot --dry-run
```

`npm test` runs without Pi, Herdr or a model, but needs `bwrap`. A temporary ledger and fake sessions are enough.

- `tests/brakes.test.mjs`: runaway protection. A report, question or stuck notice cannot dispatch a new task; the user's words and a schedule can. Eight tasks that wait for the user never keep more than three partner terminals open, and a closed partner continues its own session. Keep these tests: an early version started 292 Pi processes in three minutes.
- `tests/states.test.mjs`: the table of states, that nothing else writes a task's state, going back after a card, and what the phone is told.
- `tests/bot.test.mjs`: the bot's conversations on pi-durable with a scripted model. A message is answered once, also after a restart; a failed answer is reported, can be tried again and holds nothing back; a large task's conversation branches off and compacts from the ledger.
- `tests/persona.test.mjs`: the user's three files, and what 0.1.0 leaves behind.
- `tests/service.test.mjs`: which shell commands are held, which leave the task branch, schedule times, a held command or a bot tool that never runs twice, a report the bot ignores, where small things go, and the limits of a task conversation. No tool merges or pushes.
- `tests/merge.test.mjs`: real Git and a check that waits. Stopping during a slow check, whether it passes or fails, neither merges nor starts the task again. A tracked or new file that appears in `main` during the check stops the merge. Only committed content is checked: an uncommitted fix, or a file added next to the check's own output before or during the check, does not help, and the state of the task's directory does not matter. A lost task branch is refused, never replaced. A branch without anything new is not reported as merged, while a merge the service did not live to record is. A failed setup command goes to the user. A `main` that keeps moving ends it after five tries. One repository merges one task at a time, also under two names and from a linked worktree.
- `tests/projects.test.mjs`: the bot adds or starts a project only in the user's turn. A missing check is not asked for. One a partner brings goes back when it is fake or needs uncommitted files, and counts only after the merge. Repositories inside a project are reported and never deleted. The user's linked worktrees do not block a merge.
- `tests/access.test.mjs`: opening a terminal by hand stays within three partners, and the shell of a read-only partner or the final reviewer cannot change files, commits or refs.
- `tests/schedule.test.mjs`: a schedule cannot merge. Creation refuses `pi-bot`, `herdr` and every Git command that is not a read. The second test stores scripts directly and proves that the sandbox alone stops the merge socket, `/proc` of other processes, hidden command names, direct edits of `.git`, remounting and the session bus, while an ordinary check still works. It needs bubblewrap.

`load-test` loads the package entry, then runs `tests/load.mjs`: it opens the installed Pi inside its own process as the service does, and starts a partner in RPC mode with `extensions/task.ts`, a fake service socket and an offline model. It checks that a partner whose default model is listed late waits for it, and that no other model ever gets the task, a held push, the single reminder, the report file, and a read-only partner that tries to write.

`@earendil-works/pi-durable` is experimental and pinned to an exact version, together with `chord`. Move it only on purpose, to the version of the Pi you test with, and run everything on this page.

## Changes to what the bot is told

`npm --prefix packages/pi-bot run test:judgment` asks the real model from `~/.pi/agent/pi-bot.json` (or `PI_BOT_TEST_MODEL`) nine questions a partner might ask, twice each, and uses quota. What is easy to change later the bot must decide itself, without adding features; what is hard to undo must reach the user. A scripted model cannot show this. Run it after any change to `prompts/bot.md`, `service/tools.mjs` or the texts that wake the bot.

## Changes to scheduling, sessions or merging

Test with the real service, Herdr and Pi, a temporary `HOME` and an offline scripted provider, so that neither the user's sessions nor quota are touched. Cover at least: two large tasks in parallel, closing a partner's terminal while a command runs, `kill -9` of the service while a partner works and a card waits, `kill -9` while the bot answers, a merge conflict, “stop everything”, and a ledger from 0.1.0.

**Always cap such a run**, for example with `systemd-run --user --scope -p MemoryMax=6G -p TasksMax=600`. A scripted model must match the user's exact sentence. A rule that matches a task title also matches the report about it and dispatches forever.

With a real model, let one sentence fix a small bug in a throwaway repository and merge it.

## Known edges

- Pi replays `toolsAdded` and `toolsRemoved`. A forked task conversation still has the main conversation's tools in its history, so a test must apply both to know its tools.
- `herdr agent start` returns only when Pi is idle. A partner starts working at once, so the service treats it as started when it connects.

Regenerate the media with `node scripts/capture-package-media.mjs pi-bot`. It records the real service, Herdr session, partner and reviewer; only the model is scripted.

The phone side is tested with the app on an emulator; see [the log](docs/emulator-log.md) for what to try by hand.
