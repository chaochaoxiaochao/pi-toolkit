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

When the independent evaluator sends work back, `[goal-check]` includes the path to `review.log`. Use `/goal status` to find both logs and the disposable debug copy. Standard checks run from separate fresh copies; the evaluator corrects the original files.

A completed goal stays in the footer until you run `/goal <task>` for the next one; `/goal status` still reports it.

Goal has no overall check or review deadline. Set timeouts in the check script and return 124 so the evaluator can diagnose the timed-out step.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) · [goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh)

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/TESTING.md).
