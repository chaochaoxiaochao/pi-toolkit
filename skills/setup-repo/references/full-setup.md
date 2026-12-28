# Set up the whole repository

It is done when the gaps the user agreed to fix are committed on a new branch, the checks have been shown working, and the user has a list of what is left for them.

## What a good setup looks like

Translate this to the project's stack. If an item disagrees with the installed Pi docs, follow the docs and say so.

1. **Instructions.** `AGENTS.md` holds only what the code does not show, plus the command that runs the checks. Audit an existing file with the [`instruction-audit`](../../instruction-audit/SKILL.md) skill, `prompt` scope only, and bring its findings into the gap table. Its recorded project decisions also apply to this item.
   - Give each kind of document one place. Keep the project's existing layout; where it has none, use `GLOSSARY.md` for project terms, `docs/adr/` for decisions that are hard to reverse, and `docs/` for the rest. Create a file only when there is something to put in it.
   - Setup runs once, so write the upkeep rule into the project's `AGENTS.md`: one line per place that says what belongs there, when to read it, and which change must update it. For example: "Terms are in `GLOSSARY.md`; use them in code and docs, and update it in the change that adds, renames, or removes one."
2. **Isolation.** Pi runs commands with the user's permissions and does not ask first, so suggest a container or VM for unattended runs; see Pi's `docs/containerization.md`.
3. **Checks.** One command, `scripts/check.sh` or the project's own equivalent such as `make check-fast`, runs the format, lint, and unit checks. It works from a fresh clone on the CI system, starts its own services, stays fast, and exits non-zero if anything fails.
   - Call the existing targets in the environment the project documents, such as its container image, and keep the project's limits on parallel builds.
   - When a step needs a build artifact, either build it or stop with an error that names the missing file and the command that makes it. Never skip the step.
   - Leave out what needs a device, a full end-to-end run, or a slow mode such as a race detector. Write in the project's docs what is left out and which command covers it, and list the new command in its help output.
   - For a React and TypeScript project, suggest that the user runs `/skill:react-guardrails` for the lint setup.
   - Before installing a Git hook, find what was meant to install it and which checkouts share the real hooks folder, tell the user, and wait for their agreement.
4. **Stop condition.** For a long task, use `/goal <task>` to draft acceptance tests for the user to review. After the user runs `/goal start <name>`, Pi keeps working until the check passes and an independent reviewer agrees, or the goal pauses for the user. The goal's check should call the check command from item 3, and its `protect` list should hold the files that define that command and the acceptance tests. If `/goal` is not available, `pi install npm:@maxiaochao/pi-goal` adds it.
5. **CI.** When the repository has CI, it runs the same check command on every pull request.
6. **Review.** The `code-review` skill reviews the diff before the user does. `AGENTS.md` says what failure means in this project.

## How to do the whole setup

**Look first.** Check the Pi version, `AGENTS.md` and `CLAUDE.md` files, skills, `.pi/`, how tests run, and what CI runs on a pull request. Secrets must stay out of this transcript: leave `.env` files and `~/.pi/agent/auth.json` closed, and list only the keys of `~/.pi/agent/settings.json`, `~/.pi/agent/models.json`, and `.pi/mcp.json`. Check that what the instructions claim exists: commands, images, and hooks. When the user's request, the docs, and the code disagree, say so and follow the code. Look for another session working in the same checkout; if there is one, work in a separate worktree with the `pi-worktree` skill. Show one short table: for each of the six items, what exists, what is missing, and what does not apply. Name the three riskiest gaps and why.

**Ask what you cannot find,** one question at a time, each with your best guess: what cannot be undone here, which paths are risky, where unattended runs happen, and which task comes first and what done means for it. Then propose what to fix and what to skip. A small setup the user understands beats a complete one.

**Fix on a new branch,** riskiest first, after checking that there are no uncommitted changes. For each change, say in two sentences what it protects from, show the diff, and commit after the user agrees. Leave pushing, repository host settings, and files under `~/.pi/agent/` to the user, and give the snippet or steps instead. When something is blocked, say what the user should do instead of working around it.

**Show that it works** in a fresh clone in a temporary folder, with fake secrets and nothing that really publishes, pushes, or deploys:

- The check command exits 0 as is, and non-zero for each kind of failure you added a check for: a broken test, a formatting error, a missing artifact. Break things only in the clone. Report the exit codes and how long the passing run takes.
- Every step of the verify skill runs. If the project has none, write it with [verify.md](verify.md).

Show the output and exit codes, then remove the clone.

**End with what is left:** any steps the user must do, the `/goal <task>` line for the first task, and what you could not check.
