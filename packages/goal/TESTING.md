# Testing Pi Goal

Run from the repository root:

```bash
npm --prefix packages/goal test
npm --prefix packages/goal run load-test
node scripts/pack-package.mjs ./packages/goal --dry-run
```

`tests/goal-file.mjs` checks goal file validation: every required field and section (including `judge` and `judge_model`), optional `judge_thinking` levels, optional `protect`, `repos` (default `.`, no empty list or absolute path), a positive `max_failures`, case-insensitive section titles, all problems reported at once, and invalid YAML.

`tests/goal-extension.mjs` drives the extension with a fake Pi, a fake chat-model registry and real `bash` checks in a temporary Git project. It covers:

- Commands: parsing and completion; the interview requires an available chat model, offers every available one or only the one named in `~/.pi/agent/goal.json`, leaves out ACP models, and stops on an unavailable or ACP configured reviewer or malformed `goal.json`. The interview asks for a time target in the objective and keeps it out of the check and rubric.
- Start: refusing a missing, misnamed, incomplete or already-passing goal, an unknown reviewer or one without credentials; the start message carries the rubric, the publishing rule and the no-questions rule; the goal records its base commit.
- The write lock: write, edit, apply_patch, bash redirection and `sed -i`, by relative and absolute path, plus a change that slips past the lock or edits a protected file.
- The settle loop: each send-back names its reason (the check failed or the independent evaluator rejected the change with evidence) and includes the review log path after review. `max_failures` failures block the goal. An aborted run, a failed model call, an earlier boundary continuation (`continue: true`), or active `session-jobs` background tasks / pending deliveries skip the check without counting. A `belowEditor` widget displays `tail -f <log>` while the initial check, round check, or review runs and clears once it finishes while keeping the completed footer badge. Resume continues an active goal with its count intact or restarts a blocked goal with a fresh count. Completion requires a passing check and evaluator approval. State is rebuilt from the session branch; a new interview removes a completed goal from the footer, also after restore, while `/goal status` still reports it; stop ends the goal.
- Goal directories and repositories: a parent folder whose `.gitignore` hides a nested repository. `<name>/goal.md` is found and completed by name, and conflicts with a lone `<name>.md`; a `repos` path that is not a repository is refused; each listed repository records its own commit; the judge sees the nested repository's diff and new files with its path prefix, and names an unlisted nested repository instead of reading it as a deleted file. The whole goal directory is locked (writes into it, `rm -rf`, a file added by a script), while a sibling that only shares the prefix stays writable. An ignored goal directory is reported with the `.gitignore` fix, and a session saved before `repos` existed still judges the root repository.
- The evaluator: both passing and failing checks trigger review. Verify the configured model, check output, rubric and Git evidence. An aborted review neither passes nor counts. A provider error blocks without penalizing the worker.
- Timeouts: only exit 124 means `timed_out`, not an interrupt or text containing “timeout”. Verify startup review, blocked resume and recheck. The offline `slow` goal exercises a normal round: timeout → evaluator correction without a failure → passing check and approval.
- Directory copies: edit the debug copy to pass, then verify the real check still fails. Check that `fix_verify` updates the original, that resume and session restore rebuild from it, and that a blocked goal discards the debug copy. Reject symlinks. The offline `stuck` case checks that the legacy command gets distinct temporary paths, writes beside the copied script and leaves no run directories behind.
- Verdicts that stop or fix: the extension registers no worker tool. A `blocked` verdict blocks without a counted failure and disables further tools until the report settles; `/goal resume` locks the files the user fixed. A `fix_verify` that corrected the goal directory relocks it, keeps the failure count, and the next round runs the corrected check; the worker still cannot write it. `fix_verify` without a change, after two corrections, or for a lone goal file blocks. Changing the check with any other verdict blocks as tampering. Resume resets the correction count.
- Convergence: a review after the first one receives the earlier verdicts of the same run; a new run does not inherit them. The start message leaves the full check to Pi. `/goal resume` continues a stopped goal with its original Git baseline, while `/goal start` records a new one.

`tests/goal-print-run.mjs` runs the installed Pi headless with an offline scripted model and a distinct offline review model (`tests/fixtures/provider.ts`). The `demo` goal verifies a blocked write to the acceptance test, one send-back with its reason, the fix and the final state. In the `stuck` goal the worker stops and says the check is wrong. The evaluator's write to `goal.md` is refused, its correction of `check.sh` is accepted, and the worker then finishes. The `dropped` goal changes and adds check files but never submits a verdict: Pi must undo both and report `missing_verdict`, not a changed lock. For `stuck`, expect three check runs (startup, defective, corrected), verdicts `fix_verify → complete`, and states `active → active (1 correction) → complete` with zero failures.

The offline evaluator fixture uses real Pi side sessions. Verify the tool set (`read` only, plus `edit` and `write` while corrections remain), one reminder, separate attempt IDs, failure then success, `fix_verify` rejected for a lone goal file and resubmitted as `blocked`, a missing verdict and a rejected `complete` after a failed check. Extension tests also cover overlapping start requests, hidden full prompts and same-name resume after HEAD advances.

For a manual TUI check, run Pi with `-e ./packages/goal/extensions/goal.ts` in a scratch Git repository with at least one tool-capable chat model available, run `/goal <a small task>`, answer the five questions, then `/goal start <name>`. Confirm the footer shows the failure count, the evaluator's feedback includes `Independent evaluator log:` and the goal completes when both gates pass.

Regenerate package media with:

```bash
node scripts/capture-package-media.mjs goal
```
