# Testing Pi Goal

Run from the repository root:

```bash
npm --prefix packages/goal test
node scripts/pack-package.mjs ./packages/goal --dry-run
```

`tests/goal-file.mjs` checks goal file validation: every required field and section (including `judge` and `judge_model`), optional `protect`, `repos` (default `.`, no empty list or absolute path), `max_failures` and `pass_probability` with their bounds, case-insensitive section titles, all problems reported at once, and invalid YAML.

`tests/goal-extension.mjs` drives the extension with a fake Pi, a fake decision-model registry and real `bash` checks in a temporary Git project. It covers:

- Commands: parsing and completion; the interview only starts when a decision model can run, offers every available one or only the one named in `~/.pi/agent/goal.json`, and stops on a missing, malformed or unparsable `goal.json`.
- Start: refusing a missing, misnamed, incomplete or already-passing goal, a chat model as judge, and a decision model without credentials; the start message carries the rubric, the publishing rule and the no-questions rule; the goal records its base commit.
- The write lock: write, edit, apply_patch, bash redirection and `sed -i`, by relative and absolute path, plus a change that slips past the lock or edits a protected file.
- The settle loop: each send-back names its reason (the check script failed, or the judge model rejected the change with the failing rubric items and their probabilities), `max_failures` failures block the goal, an aborted run or a failed model call skips the check without counting, resume continues an active goal with its count intact or restarts a blocked goal with a fresh count, and a passing check plus judge completes it. State is rebuilt from the session branch; stop ends the goal.
- Goal directories and repositories: a parent folder whose `.gitignore` hides a nested repository. `<name>/goal.md` is found and completed by name, and conflicts with a lone `<name>.md`; a `repos` path that is not a repository is refused; each listed repository records its own commit; the judge sees the nested repository's diff and new files with its path prefix, and names an unlisted nested repository instead of reading it as a deleted file. The whole goal directory is locked (writes into it, `rm -rf`, a file added by a script), while a sibling that only shares the prefix stays writable. An ignored goal directory is reported with the `.gitignore` fix, and a session saved before `repos` existed still judges the root repository.
- The judge: it sees the diff and new files but not the conversation; an aborted call neither passes nor counts; a failed call blocks the goal without counting as the model's failure; the pass threshold defaults to 0.9, `goal.json` `passProbability` changes it, and the goal's `pass_probability` overrides that.

`tests/goal-print-run.mjs` runs the installed Pi headless (`-p "/goal start demo"`) in a Git repository with a goal directory (`.pi/goals/demo/goal.md` and its `check.sh`), an offline scripted model and an offline decision model (`tests/fixtures/provider.ts`). The model tries to overwrite the locked acceptance test, claims to be done, is sent back because the check script failed, then creates the file, and the judge passes it. The test asserts the blocked write, one send-back with its reason, the final reply, and the recorded states. It also proves the extension loads in a real Pi; `pi -ne -e <entry>` alone exits 0 even for an extension that fails to load.

For a manual TUI check, run Pi with `-e ./packages/goal/extensions/goal.ts` in a scratch Git repository with at least one decision model available, run `/goal <a small task>`, answer the five questions, then `/goal start <name>`. Confirm the footer status shows the failure count, each send-back says whether the check script or the judge model failed, and the goal completes when both pass.

Regenerate package media with:

```bash
node scripts/capture-package-media.mjs goal
```
