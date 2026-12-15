# Pi Scheduler

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-scheduler)](https://www.npmjs.com/package/@maxiaochao/pi-scheduler)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/package.json)

Session-scoped recurring prompts (`/schedule`) with a live widget above the editor and safe turn-boundary `followUp` delivery.

**Why:** Polling CI or deployments manually wastes attention, while naive timers interrupt active turns. Session-scoped schedules follow up safely between turns and clean up automatically on exit.

![Live multi-schedule widget and /schedule list](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
pi install npm:@maxiaochao/pi-scheduler
pi update npm:@maxiaochao/pi-scheduler
```

## Usage & Demo

<details>
<summary>Watch /schedule add / list / cancel walkthrough (GIF)</summary>

![Scheduler interactive walkthrough](docs/demo.gif)

</details>

```text
/schedule Check CI; report completion or failure.        # every 20s default
/schedule add 5m Check deployment health.                # custom interval (1s–7d)
/schedule list                                           # list active schedules
/schedule cancel [schedule-id]                           # omit ID if only one active
/schedule clear                                          # cancel all
```

Agent tool: `schedule({ action: "add" | "list" | "cancel" | "clear", every?, prompt?, id? })` (`every` is required on `add`).

## Semantics

- **Safe delivery:** Queues via `followUp` (waits for active turns); at most **1** pending prompt per schedule (missed ticks coalesce).
- **Session-scoped:** All timers clear on `/new`, `/resume`, `/fork`, `/reload`, or exit.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/TESTING.md).
