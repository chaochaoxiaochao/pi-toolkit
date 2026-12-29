# OpenAI Account Pool usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md)

## Try it

Install the package, then run `/codex_pool` interactively. The first enrollment can migrate the current login. Use `/codex_pool status` to check the result. New sessions follow the global preference; an existing conversation can remain pinned. Run `/codex_pool use auto` to undo a preference.

```text
/codex_pool            Interactive enrollment wizard (migrates existing login on first run)
/codex_pool status     Show status panel & refresh 5h/weekly quota and subscription details (★preferred, ●session)
/codex_pool use [n]    Set global preferred account (`use auto` restores numeric order)
/codex_pool remove     Remove an account (`remove 2` or `remove email`)
/codex_pool off        Restore native single-account login before uninstalling
```

## Failover & Credential Boundaries

- **Subscription details:** The panel shows cached data first, then fresh quota, then plan, local expiry date and renewal status when available. If the private subscription endpoint fails, the last saved details may be stale. Subscription details never determine failover.
- **Strict failover:** Rotates **only** on structured `usage_limit_reached` or proven auth failure (`invalid_grant`, `401` after forced refresh), and **only before any outward output** starts. Generic `429`, `5xx`, and network errors never trigger rotation.
- **Credential authority:** `~/.pi/agent/auth.json` stays the sole credential store (the primary `openai-codex` entry keeps only a non-secret reference). Shared cooldowns and 30s single-probe recovery leases live in `~/.pi/agent/openai-account-pool/state.json`.
- **Sticky routing:** Active sessions stay pinned to their current account to preserve prompt-cache affinity; expired tokens refresh under a lock once across concurrent processes.

## Troubleshooting

There is deliberately no JSON template to copy. Use the interactive commands instead of editing authentication or runtime state. Never publish status output. To uninstall, run `/codex_pool off` first and confirm native login works before removing the package.
