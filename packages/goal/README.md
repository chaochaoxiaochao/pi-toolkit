# Pi Goal

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md)

[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/package.json)

Turn a vague task into a reviewed goal through a fixed interview (`/goal <task>`), then keep Pi working until the goal's check command passes.

**Why:** An agent that decides for itself when it is done tends to pick a bar it can reach. Here a command the user approved decides, and the run cannot edit that command or its tests while it works.

## Install & Update

```bash
pi install npm:@maxiaochao/pi-goal
pi update npm:@maxiaochao/pi-goal
```

## Usage

```text
/goal Make the CSV export handle quoted commas   # fixed interview, then writes .pi/goals/<name>.md
/goal start csv-quotes                           # runs the check once (it must fail), then starts
/goal status                                     # same as /goal
/goal resume                                     # continue a blocked goal with a fresh count
/goal stop                                       # end the goal
```

1. **Interview.** `/goal <task>` sends the model a fixed script (`prompts/interview.md`). It reads the code, then asks exactly five questions in one round, each with a recommended answer: objective, what done means (shown as acceptance items and a check command), off-limits, whether publishing is allowed, and what the report contains. It drafts the acceptance test and the goal file, and shows that the check fails now. It does not start the work.
2. **Start.** `/goal start <name>` validates the file, runs the check once and refuses to start if it already passes, then sends the goal to the model.
3. **Loop.** Each time the model stops (`agent_before_settle`), the extension runs the check. Exit 0 completes the goal. A failure sends the model back with the output. After three failures in a row the goal is **blocked**: the model gets one turn to report, and `/goal resume` continues once you have fixed the cause.

It runs in the foreground by default. For a background run, start Pi in another terminal or Herdr pane with the command as its first message: `pi --approve "/goal start <name>"`. In print mode (`-p`) the command waits until the goal settles.

## Goal file

`.pi/goals/<name>.md`, written by the interview and kept in the repository:

```markdown
---
check: node tests/acceptance/csv-quotes.mjs && npm test
publish: allowed        # or forbidden
protect:
  - tests/acceptance/csv-quotes.mjs
---
## Objective
## Done
## Off limits
## Report
```

Every field and section is required, so a skipped interview question stops the goal from starting.

## Semantics

- **The check decides, not the model.** The model has no tool to mark a goal done.
- **Locked files.** While a goal is active, writes to the goal file and every `protect` path are blocked, and their SHA-256 is compared before each check. A changed file blocks the goal even if the check now passes.
- **Session state.** Status and failure count are session entries, so they follow `/resume`, `/fork` and `/tree`. Pressing Escape skips the check for that stop; the goal stays active.
- **Publishing** is an instruction to the model, not enforced by the extension. Enforce it with a project guard if it matters.

## Limits

The write lock matches tool arguments and command text. A script the model writes and runs, `sh -c`, or a variable path gets past it; the hash comparison then blocks the goal at the next stop.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md).
