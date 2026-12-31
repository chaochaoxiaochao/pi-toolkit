# Goal usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json)

## Try it

Use a disposable Git repository with an initial commit and Node.js. Put the two example files in `.pi/goals/greet/`. Select an available tool-capable reviewer in `goal.md` and inspect the shell script. Run `/goal start greet`. The initial check should find the missing files. After the worker writes them, the script tests two inputs and the reviewer checks for hard-coding and documentation.

[goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh)

```text
/goal start greet
/goal status
```

These two commands are enough for the supplied files. To design a different goal from scratch, start with `/goal <task>` instead.

1. **Interview.** `/goal <task>` sends the model a fixed script (`prompts/interview.md`). It reads the code, then asks exactly five questions in one round, each with a recommended answer: objective (with a time target), what done means (shown as acceptance items and a check command), off-limits, whether publishing is allowed, and what the report contains. It drafts the acceptance test and the goal file, and shows that the check fails now. It does not start the work.
2. **Start.** `/goal start <name>` validates the file, runs the check once and refuses to start if it already passes, then sends the goal to the model.
3. **Loop.** Each time the model stops (`agent_before_settle`) with no active background jobs or pending completions, the extension runs the check. An independent evaluator reviews both passing and failing checks; it can read the workspace and correct only the goal's check files. Completion requires both the check and the judge to pass. From the second review on, the evaluator also sees the earlier verdicts of the run. The worker runs only focused tests and leaves the full check to Pi. The worker gets the failure reason, including the check output or rejected rubric items. After three consecutive failures by default the goal is **blocked**. Fix the cause and run `/goal resume`.

It runs in the foreground by default. For a background run, start Pi in another terminal or Herdr pane with the command as its first message: `pi "/goal start <name>"`. In print mode (`-p`) the command waits until the goal settles.

**To change the reviewer of an existing goal**, edit `judge_model` in its goal file while it is blocked, then run `/goal resume`. `judgeModel` in `goal.json` applies only to new goals.

**After a pause**, fix the cause and use `/goal resume`. For a blocked goal, `/goal start <same-name>` does the same: reload the files, reset the failure count and keep existing Git baselines. Only an interrupted initial check needs to run again. `/goal resume` also continues a goal ended with `/goal stop`, so you can stop a running goal, edit `goal.md` or the check, and resume with the original baselines. `/goal start` after a stop begins a new run with new baselines.

**Timeouts.** `/goal status` shows `last check: timed_out` after the script exits 124. This is a check result, not a verdict. The evaluator can send an implementation stall back to the worker, correct a faulty check or justify a longer wait, or block if the cause is unclear. A performance requirement still applies. Without a script deadline a hung command may wait indefinitely; inspect `check.log` and interrupt if necessary.

**Watching a round.** The check and the evaluator run outside the chat; the footer shows which one is running and for how long, and a `tail -f` line for the active log appears below the editor while it runs (and clears once finished). Both stream to logs, which `/goal start`, `/goal resume` and `/goal status` also print:

```bash
tail -f /tmp/pi-goal/<session-id>/<name>/check.log /tmp/pi-goal/<session-id>/<name>/review.log
```

**Knowing it finished.** The worker’s last reply is written before Pi runs the final check, so it may still say the check has not passed. When the check and the evaluator both pass, Pi adds a green `✅ Goal <name> is complete` message below that reply with the check command, its exit code, the evaluator’s summary and both log paths, and the footer keeps showing `✅ <name> complete`. The message is part of the worker’s context, so on the next prompt the worker knows the goal finished. Print mode keeps its output as the worker’s reply and sends the same message with the next prompt in that session instead.

`check.log` holds the check command's output as it runs, then its exit code. `review.log` holds the prompt the evaluator received, then its thinking, text and tool calls, then its verdict. Each round overwrites both. When the check fails, the worker gets the end of the output and the path to the full log. The directory is the system temporary directory, which may not be `/tmp`.

**Where to debug.** For directory goals, `/goal status` shows the worker’s `pi-goal-debug-*` directory. Import or run helpers there; set `GOAL_DIR` to that path for manual commands. The copy is disposable. Pi replaces it on resume, session restore or `fix_verify` and removes it on pause, completion, stop or session shutdown.

Each standard check runs in its own `pi-goal-run-*` copy, verified against the original hash and removed after the check. The evaluator edits the originals, so losing temporary files does not undo corrections. If the review ends without an accepted `fix_verify`, Pi restores the files the evaluator changed. Killing the Pi process during a review can leave them changed. This is not a sandbox: writing to the original directory still blocks the goal.

## Semantics

- **The worker cannot mark a goal done.** Only the reviewer can call `goal_verdict`, and a failed check rules out `complete`.
- **The worker cannot stop the goal either.** It has no tool to block or finish. When the check, the rubric or the goal looks wrong, or the next step needs a forbidden action or something outside its reach, it stops and explains why. The evaluator then decides.
- **The evaluator corrects a wrong check.** Before it submits `fix_verify`, it must change the files in the goal directory. It can write nowhere else, and never `goal.md`, which holds the criteria and the check command. Pi locks the corrected files again and sends the worker back without counting a failure; the next stop runs the corrected check. It allows at most two corrections per start or resume. A lone `<name>.md` goal, or a check written inline in `goal.md`, cannot be corrected, so the evaluator uses `blocked`.
- **A blocked verdict hands the goal to you.** `blocked` pauses the goal with the evaluator's reason and no counted failure, and the worker reports without further tools. `/goal status` shows the reason. Fix the cause, then `/goal resume` to lock the updated files and continue.
- **Review the check before starting.** The initial check runs before any model sees it.
- **Locked files.** While a goal is active, writes to the goal directory and every `protect` path are blocked, and their SHA-256 is compared before each check; adding a file to the goal directory counts as a change. A changed file blocks the goal even if the check now passes. `/goal start` warns when Git ignores a locked path, because then it cannot be committed with the goal.
- **Session state.** Status and failure count are session entries, so they follow `/resume`, `/fork` and `/tree`. Pressing Escape, or a model call that fails after Pi's retries (rate limit, empty balance), skips the check for that stop without counting a failure; the goal stays active.
- **Tamper check after every tool call.** A locked file changed by a script that got past the write lock blocks the goal right after that call.
- **Publishing** is an instruction to the model, not enforced by the extension. Enforce it with a project guard if it matters.

## Limits

The write lock matches tool arguments and command text. A script the model writes and runs, `sh -c`, or a variable path gets past it; the hash comparison then blocks the goal at the next stop.

## Troubleshooting

`/goal status` shows the current state. If the check itself is wrong, fix it while blocked, then run `/goal resume`. Do not use `/goal start` after a stop unless you want a new baseline. A model that works in the main chat may not support side sessions. If the reviewer cannot submit, choose one that supports tool calls in a separate Pi session.
