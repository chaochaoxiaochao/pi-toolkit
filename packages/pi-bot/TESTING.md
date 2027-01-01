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
- `tests/bot.test.mjs`: the bot's conversation on pi-durable with a scripted model. A message is answered once, also after a restart; two messages are two answers; words that got no answer stay marked until they get one; the conversation sums itself up and people still read all of it.
- `tests/persona.test.mjs`: the user's three files, and the ledger of an earlier version, which is put aside once.
- `tests/service.test.mjs`: which shell commands are held, which leave the task branch, schedule times, a held command or a bot tool that never runs twice, a report the bot ignores, where small things go, moving the user's words, changing an answer, a new session, and project memory. No tool merges, pushes or answers for the user.
- `tests/merge.test.mjs`: real Git and a check that waits. Stopping during a slow check, whether it passes or fails, neither merges nor starts the task again. A tracked or new file that appears in `main` during the check stops the merge. Only committed content is checked: an uncommitted fix, or a file added next to the check's own output before or during the check, does not help, and the state of the task's directory does not matter. A lost task branch is refused, never replaced. A branch without anything new is not reported as merged, while a merge the service did not live to record is. A failed setup command goes to the user. A `main` that keeps moving ends it after five tries. One repository merges one task at a time, also under two names and from a linked worktree.
- `tests/projects.test.mjs`: the bot adds or starts a project only in the user's turn. A missing check is not asked for. One a partner brings goes back when it is fake or needs uncommitted files, and counts only after the merge. Repositories inside a project are reported and never deleted. The user's linked worktrees do not block a merge.
- `tests/access.test.mjs`: opening a terminal by hand stays within three partners, and the shell of a read-only partner cannot change files, commits or refs.
- `tests/schedule.test.mjs`: a schedule cannot merge. Creation refuses `pi-bot`, `herdr` and every Git command that is not a read. The second test stores scripts directly and proves that the sandbox alone stops the merge socket, `/proc` of other processes, hidden command names, direct edits of `.git`, remounting and the session bus, while an ordinary check still works. It needs bubblewrap.

`load-test` loads the package entry, then runs `tests/load.mjs`: it opens the installed Pi inside its own process as the service does, and starts a partner in RPC mode with `extensions/task.ts`, a fake service socket and an offline model. It checks that a partner whose default model is listed late waits for it, and that no other model ever gets the task, a held push, a merge through `gh api -iX PUT` that waits while `gh` is never started, the single reminder, the report file, and a read-only partner that tries to write.

`@earendil-works/pi-durable` is experimental and pinned to an exact version, together with `chord`. Move it only on purpose, to the version of the Pi you test with, and run everything on this page.

## Changes to what the bot is told

`npm --prefix packages/pi-bot run test:judgment` puts the real model from `~/.pi/agent/pi-bot.json` (or `PI_BOT_TEST_MODEL`) in the place of an agent, in nine situations, twice each, and uses quota. What is easy to change later it must settle itself; what is hard to undo must reach the user. Nobody stands in between any more, so run it after any change to `dispatchText` or `ASK` in `service/texts.mjs`.

After a change to `prompts/bot.md`, `service/tools.mjs` or `service/names.mjs`, run the ten mixed runs below.

## End to end

Both suites write their cases to the path in `RESULT` and clean up after themselves.

```bash
systemd-run --user --scope -q --collect -p MemoryMax=6G -p TasksMax=600 node packages/pi-bot/tests/e2e/real.mjs
systemd-run --user --scope -q --collect -p MemoryMax=6G -p TasksMax=600 node packages/pi-bot/tests/e2e/model.mjs
```

- `real.mjs`: the real service, Herdr and Pi in a temporary `HOME`, with scripted models. Three tasks ask at once and finish at once, with a wish and a stop in between; the service is killed with `kill -9` while an agent works, while cards wait and while the bot answers. Run it after any change to scheduling, sessions, merging or the ledger.
- `model.mjs`: the real model as the bot, in ten mixed runs with agents under the test's control. No wrong stop, no wrong route, nothing lost, nothing twice. It uses quota. `PI_BOT_RUNS=3` runs fewer.

The scripted models are in `tests/e2e/provider.ts`. A story in `E2E_STORY` gives them other words, as the phone's tests do.

**Always cap such a run**, for example with `systemd-run --user --scope -p MemoryMax=6G -p TasksMax=600`. A scripted model must match the user's exact sentence. A rule that matches a task title also matches the report about it and dispatches forever.

## Known edges

- `test:judgment` is not stable. With `openai-codex/gpt-6.3-astra` on 2027-01-01 two of four full runs failed, each on one answer of 修分页. Alone, that case failed 8 of 60 times. The model decides rightly (“不改，只修分页”) but says so in words and calls no tool, which counts as a failure. Giving the scenario `task_plan`, then also `read` and `edit`, or saying that the steps were already reported, made it fail more often, so the scenario is unchanged. Read the FAIL lines: “没有动手” is this, “问用户” or “自己定” in the wrong place is a wrong judgement.
- `herdr agent start` returns only when Pi is idle. A partner starts working at once, so the service treats it as started when it connects.

Regenerate the media with `node scripts/capture-package-media.mjs pi-bot`. It records the real service, Herdr session, partner and reviewer; only the model is scripted.

The phone side is tested with the app on an emulator; see [the log](docs/emulator-log.md) for what to try by hand.
