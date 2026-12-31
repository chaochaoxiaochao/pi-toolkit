# Pi Goal

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-goal)](https://www.npmjs.com/package/@maxiaochao/pi-goal)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#standalone-packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/package.json)

Turn a vague task into a reviewed goal through a fixed interview (`/goal <task>`), then keep Pi working until the check passes and an independent reviewer confirms completion.

**Why:** An agent that decides for itself when it is done tends to pick a bar it can reach. Here a command the user approved decides, and the run cannot edit that command or its tests while it works.

![A premature claim is sent back by the failing check; the fix completes the goal](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
pi install npm:@maxiaochao/pi-goal
pi update npm:@maxiaochao/pi-goal
```

## Demo

<details>
<summary>Watch a /goal start run (GIF)</summary>

![Goal run walkthrough](docs/demo.gif)

</details>

## Quick start

Enter `/goal Document the greeting command` in a Git repository. Review the five answers and the proposed check before starting.

When the independent evaluator sends work back, `[goal-check]` includes the path to `review.log`. While a check or review runs, Pi shows a `tail -f` line below the editor and clears it once the step finishes. Use `/goal status` to find both logs and the disposable debug copy. Standard checks run from separate fresh copies; the evaluator corrects the original files.

To change the goal or its check during a run, use `/goal stop`, edit the files, then `/goal resume`. The original Git baseline is kept.

A completed goal stays in the footer until you run `/goal <task>` for the next one; `/goal status` still reports it.

Goal has no overall check or review deadline. Set timeouts in the check script and return 124 so the evaluator can diagnose the timed-out step.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) · [goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh)

## How Goal works

`/goal <task>` prepares an acceptance plan for you to review. Only `/goal start <name>` starts the run. Pi records the starting Git commits, locks the files that define acceptance, and runs an initial check. If that check already passes, Pi refuses to start so you can review the criteria.

```mermaid
flowchart TD
    Worker["Worker: main Pi session"] --> Boundary["Pi: agent_before_settle"]
    Boundary --> Check["Goal extension runs the check command"]
    Check --> Review["Independent reviewer reads evidence and calls goal_verdict"]
    Review --> Decision{"Goal extension applies the verdict"}
    Decision -->|"Check passed + complete"| Done["Goal complete"]
    Decision -->|"Retry or corrected check"| Worker
    Decision -->|"Blocked or failure limit reached"| Paused["Paused: fix the cause, then /goal resume"]
```

1. **Worker:** The main Pi session receives the objective and rubric and changes the project. It cannot change the locked acceptance files or mark the goal complete.
2. **Before idle:** Goal listens for `agent_before_settle`. Pi emits this event when it is about to stop on its own. Unlike `agent_settled`, the final idle notification, this event lets the extension request another round. Goal skips the check after a worker abort or model error, or while background jobs or another extension's continuation are still active.
3. **Check:** The extension runs the `check` command from `goal.md` against the current project, not through either agent. For a directory goal, `GOAL_DIR` points to a fresh copy of the locked goal directory, separate from the worker's debug copy. Exit `0` passes; exit `124` reports a timeout.
4. **Review:** A separate Pi session uses `judge_model` to review the rubric, the check result even if it failed, the Git diff and recent worker activity. It submits `goal_verdict` with evidence. It has no shell tool.
5. **Decision:** A passing check **and** a `complete` verdict finish the goal. On `continue`, the extension gives `[goal-check]` feedback to the same worker and returns `continue: true` to Pi, unless the run has reached `max_failures`. On `fix_verify`, the reviewer corrects only the check files, not `goal.md`; the next round runs the corrected check without counting a worker failure. A `blocked` verdict or the failure limit pauses the goal for you.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md).
