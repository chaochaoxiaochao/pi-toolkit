# Scheduler usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.md)

## Try it

Ask for a progress reminder every five minutes with `/schedule add 5m Summarize test progress`. Verify the interval with `/schedule list`. When the work ends, cancel just that entry with `/schedule cancel <id>`, substituting its displayed ID. If it is the only reminder, omit the ID.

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

## Troubleshooting

No configuration file is required. This schedules a prompt, not an operating-system job. If the agent is busy, wait for a turn boundary; do not add a duplicate reminder. `/schedule clear` removes every reminder in the session.
