## 2026-12-31 - v0.1.17

- Pi Bot 0.2 on pi-durable with persona files, swipe-to-delete and openai-cache-12h, ACP startup model fix and supervisor mode, Goal live log widget and background-job check deferral

## 2026-12-31 - v0.1.16

- expand personal-setup examples with sanitized ~/.pi reference configs

## 2026-12-23 - v0.1.15

- Reduce repeated review rounds and duplicate checks, undo unsubmitted check edits, and resume stopped goals
- Give the evaluator the earlier verdicts of the run, ask it to report every problem at once, and send work back only for unmet requirements or real defects
- Tell the worker to run only focused tests and leave the full check to Pi, and stop the evaluator from asking for another full run
- Undo the evaluator's check edits when it ends without an accepted `fix_verify`, and show why the review failed
- Let `/goal resume` continue a stopped goal with its original Git baseline

## 2026-12-22 - v0.1.14

- Suggest a time target in the interview objective, as guidance rather than an acceptance item

## 2026-12-22 - v0.1.13

- Reject ACP (AGY) review models before work starts and explain how Goal works
- Reject ACP (`agy/...`) review models when a goal starts or a blocked goal resumes, and leave them out of the interview, instead of failing at the first review.
- Name the goal file to change when its review model cannot run, and check the model when an active goal resumes.

## 2026-12-22 - v0.1.12

- Clear a completed goal from the footer when the interview for a new goal starts

## 2026-12-22 - v0.1.11

- Tell the worker that a goal completed after its last reply, including in print mode on the next prompt

## 2026-12-21 - v0.1.10

- Show a green completion message below the worker's last reply and keep a green complete status in the footer

## 2026-12-21 - v0.1.9

- Keep debugging separate from verified checks and let the evaluator diagnose script-reported timeouts without fixed check or review deadlines.
- Give the worker a disposable debug copy. Run the standard check in a fresh verified copy each time and keep evaluator corrections in the original goal directory.
- Remove the fixed check and evaluator deadlines. Checks can report a timeout with exit 124 for independent review, including at startup.

## 2026-12-21 - v0.1.8

- Identify the independent evaluator in goal feedback and include the review.log path.

## 2026-12-21 - v0.1.7

- Stream the goal check and review agent to tail-able logs; kill the whole check process group on timeout or Escape

## 2026-12-21 - v0.1.6

- Only the evaluator stops a goal: remove goal_block; fix_verify lets the evaluator correct the check files, relocked and run next round

## 2026-12-21 - v0.1.5

- Resumed goals treat earlier check and review errors as stale

## 2026-12-21 - v0.1.4

- Goal evaluator thinking level via judge_thinking and judgeThinking

## 2026-12-21 - v0.1.3

- Goal evaluator-only verdicts, resume for blocked goals, footer status during check and review
- Resume a blocked goal on same-name start. Keep its Git baseline, show startup progress and hide the long worker instructions.
- Replace classifier scoring and thresholds with a read-only Pi evaluator for both failed and passing checks. Set `judge_model` to a tool-capable chat model (`provider/model`). Require a structured `goal_verdict` through the shared report protocol.

- Add the `goal_block(reason)` tool, active only while a goal runs: the model calls it when the locked goal, check or rubric is wrong or harmful, the next step needs something the goal forbids, or a blocker is outside its reach. The goal becomes blocked with the model's reason and no counted failure, its files unlock, and the check does not run again; `/goal resume` continues after the fix. The start message, the lock reason and each send-back point to it, and fall back to "stop and say so in your report" when a `--tools` allowlist leaves it out.

## 2026-12-18 - v0.1.2

- Allow /goal resume to continue an active goal without resetting its failure count
- Allow `/goal resume` to continue an active goal (for example after a failed model call, Escape, or session reload) without resetting its failure count or locks; resuming a blocked goal still reloads the goal file and resets the count.

## 2026-12-18 - v0.1.1

- Keep each goal in its own locked directory, and let a goal list the Git repositories the judge sees
- Each goal is a directory, `.pi/goals/<name>/goal.md` with its acceptance files beside it. The whole directory is locked while the goal runs, including files added to it, so acceptance files need no `protect` entry. A lone `.pi/goals/<name>.md` from 0.1.0 still works.
- Add `repos`: the Git repositories the judge sees, relative to the goal root (default `.`). A parent folder can list a nested repository its `.gitignore` hides; each records its own start commit, and the judge's evidence prefixes paths with the repository. An unlisted nested repository is named in the evidence instead of shown as a deleted file.
- `/goal start` warns when Git ignores a locked path, with the `.gitignore` fix.
- The interview now says the check runs from the goal root and is stopped after 30 minutes, that the check must `cd` into a repository itself, and which repositories the judge sees.

## 2026-12-18 - v0.1.0

- Add /goal: a fixed interview writes a goal, and Pi keeps working until its check script and a decision-model judge both pass
- Add `/goal <task>` with a fixed five-question interview that writes `.pi/goals/<name>.md` and an acceptance test.
- Add `/goal start`, `status`, `resume` and `stop`. The goal's check runs each time Pi settles; three failures in a row block the goal.
- Each send-back names its reason: the check script failed, or the judge rejected the change. The start message tells the model nobody answers questions while the goal runs.
- Skip the check, without counting a failure, when the run was aborted or the model call failed after Pi's retries.
- Lock the goal file and its protected paths while a goal is active, and block the goal if one changes, including right after any tool call.
- Require a judge: after the check passes, a decision (classifier) model answers one yes/no question per rubric item, and each item needs the pass probability (default 0.9).
- Read `judgeModel` and `passProbability` from `~/.pi/agent/goal.json`; a goal file can override them with `judge_model`, `pass_probability` and `max_failures`.
