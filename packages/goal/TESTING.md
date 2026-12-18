# Testing Pi Goal

Run from the repository root:

```bash
npm --prefix packages/goal test
node scripts/pack-package.mjs ./packages/goal --dry-run
```

`tests/goal-file.mjs` checks goal file validation: every required field and section, optional `protect`, case-insensitive section titles, all problems reported at once, and invalid YAML.

`tests/goal-extension.mjs` drives the extension with a fake Pi and real `bash` checks in a temporary project. It covers command parsing and completion, the interview message, refusing a missing, misnamed, incomplete or already-passing goal, the write lock (write, edit, apply_patch, bash redirection and `sed -i`, by relative and absolute path), the settle loop through three failures to blocked, resume with a fresh count, completion, state rebuilt from the session branch, a changed protected file blocking the goal, and stop.

`tests/goal-print-run.mjs` runs the installed Pi headless (`-p "/goal start demo"`) with an offline scripted model (`tests/fixtures/provider.ts`). The model tries to overwrite the locked acceptance test, claims to be done, is sent back by the failing check, then creates the file. The test asserts the blocked write, one send-back, the final reply, and the recorded states. It also proves the extension loads in a real Pi; `pi -ne -e <entry>` alone exits 0 even for an extension that fails to load.

For a manual TUI check, run Pi with `-e ./packages/goal/extensions/goal.ts` in a scratch Git repository, run `/goal <a small task>`, answer the five questions, then `/goal start <name>`. Confirm the footer status shows the failure count and that the goal completes when the check passes.

Regenerate package media with:

```bash
node scripts/capture-package-media.mjs goal
```
