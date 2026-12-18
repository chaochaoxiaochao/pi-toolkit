# Pi Goal

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-goal)](https://www.npmjs.com/package/@maxiaochao/pi-goal)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/package.json)

Turn a vague task into a reviewed goal through a fixed interview (`/goal <task>`), then keep Pi working until the goal's check command passes.

**Why:** An agent that decides for itself when it is done tends to pick a bar it can reach. Here a command the user approved decides, and the run cannot edit that command or its tests while it works.

![A premature claim is sent back by the failing check; the fix completes the goal](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
pi install npm:@maxiaochao/pi-goal
pi update npm:@maxiaochao/pi-goal
```

## Usage & Demo

<details>
<summary>Watch a /goal start run (GIF)</summary>

![Goal run walkthrough](docs/demo.gif)

</details>

```text
/goal Make the CSV export handle quoted commas   # fixed interview, then writes .pi/goals/<name>/
/goal start csv-quotes                           # runs the check once (it must fail), then starts
/goal status                                     # same as /goal
/goal resume                                     # continue an active or blocked goal (blocked resets the failure count)
/goal stop                                       # end the goal
```

1. **Interview.** `/goal <task>` sends the model a fixed script (`prompts/interview.md`). It reads the code, then asks exactly five questions in one round, each with a recommended answer: objective, what done means (shown as acceptance items and a check command), off-limits, whether publishing is allowed, and what the report contains. It drafts the acceptance test and the goal file, and shows that the check fails now. It does not start the work.
2. **Start.** `/goal start <name>` validates the file, runs the check once and refuses to start if it already passes, then sends the goal to the model.
3. **Loop.** Each time the model stops (`agent_before_settle`), the extension runs the check. If it exits 0, a decision model judges the change against the rubric; the goal completes only when both pass. A failure sends the model back with its reason: the check script failed (with its output), or the judge rejected the change (with the rubric items it did not accept). The goal tells the model that nobody answers questions while it runs, so it decides ambiguous points itself and lists them in its report. After three failures in a row the goal is **blocked**: the model gets one turn to report, and `/goal resume` continues once you have fixed the cause.

It runs in the foreground by default. For a background run, start Pi in another terminal or Herdr pane with the command as its first message: `pi --approve "/goal start <name>"`. In print mode (`-p`) the command waits until the goal settles.

## Goal file

Each goal is a directory, written by the interview and kept in the repository:

```text
.pi/goals/csv-quotes/
  goal.md       # the goal file below
  check.sh      # the acceptance test, and any files it needs
```

```markdown
---
check: bash .pi/goals/csv-quotes/check.sh && npm test
publish: allowed        # or forbidden
judge: |                # rubric for what a command cannot test, one item per line
  README shows how to run it, with the exact output.
judge_model: opencode/jev-1.13-free   # a decision (classifier) model
---
## Objective
## Done
## Off limits
## Report
```

Every field and section above is required, so a skipped interview question stops the goal from starting. Optional fields:

```yaml
repos: [., services/api]         # default: [.]; Git repositories the judge sees, relative to the goal root
protect: [fixtures/input.csv]    # files outside the goal directory to lock as well
max_failures: 5                  # default: 3
pass_probability: 0.8            # default: goal.json, else 0.9
```

The goal root is the directory Pi runs in. The check runs there with bash and is stopped after 30 minutes; it must `cd` into a repository itself when the project's commands need that. A goal from 0.1.0, a lone `.pi/goals/<name>.md` with its tests under `protect`, still works.

**Several repositories.** When the root is a parent folder whose `.gitignore` hides the repository the task changes, or holds several repositories, list each one under `repos`. A repository that is not listed is invisible to the judge: its changes do not count.

## Configuration

`~/.pi/agent/goal.json`, optional:

```json
{ "judgeModel": "opencode/jev-1.13-free", "passProbability": 0.9 }
```

- `judgeModel`: the decision model the interview offers. A provider can list decision models your account cannot call; without this setting the interview offers every available one.
- `passProbability`: the probability each rubric item needs, above 0 and at most 1. A goal's `pass_probability` overrides it.

## Semantics

- **The check decides, not the model.** The model has no tool to mark a goal done.
- **Locked files.** While a goal is active, writes to the goal directory and every `protect` path are blocked, and their SHA-256 is compared before each check; adding a file to the goal directory counts as a change. A changed file blocks the goal even if the check now passes. `/goal start` warns when Git ignores a locked path, because then it cannot be committed with the goal.
- **Session state.** Status and failure count are session entries, so they follow `/resume`, `/fork` and `/tree`. Pressing Escape, or a model call that fails after Pi's retries (rate limit, empty balance), skips the check for that stop without counting a failure; the goal stays active.
- **Judge.** A passing check is not enough: a separate model call with a fresh context gets the rubric and every change since the goal started in each listed repository (diff plus changed and new files, paths prefixed with the repository) and must accept it. The decision (classifier) model answers one yes/no question per rubric item. Its answer is the probability that the item holds, and each item needs at least `pass_probability`. `/goal start` probes the judge once, so missing credentials show up before the run. A judge that cannot run blocks the goal instead of counting against the model.
- **Tamper check after every tool call.** A locked file changed by a script that got past the write lock blocks the goal right after that call.
- **Publishing** is an instruction to the model, not enforced by the extension. Enforce it with a project guard if it matters.

## Limits

The write lock matches tool arguments and command text. A script the model writes and runs, `sh -c`, or a variable path gets past it; the hash comparison then blocks the goal at the next stop.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md).
