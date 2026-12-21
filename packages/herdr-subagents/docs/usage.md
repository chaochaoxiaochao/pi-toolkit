# Herdr Subagents usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json)

## Try it

Open Pi inside Herdr. Run `/herdr-subagents agents` to confirm `reviewer` and `explorer` are available. Give the agent the example task list as arguments to `herdr_subagents`, not as a settings file. Use `/herdr-subagents active` to follow both panes. Compare the two reports: one covers behavior, the other missing tests.

[Example tool arguments: review.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/examples/review.json)

## Execution & Navigation

- **Explicit Personas required:** Every task specifies `agent` (`explorer`, `reviewer`, `worker`, or a custom Persona). Write batches run sequentially in foreground (`concurrency: 1`); read-only batches support `concurrency: N` and `background: true` (with Toolkit Core idle prompt-cache warming—see [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md)).
- **Live panes & Fleet:** Click any Fleet row in Pi 1.4+ fullscreen mode (or `/herdr-subagents focus <n>`) to jump into that pane; press `Alt+P` or `/parent` inside a child pane to jump back. Unfocused finished tabs auto-close.
- **Structured reporting:** Children finish by calling `subagent_report` (persisted under `.pi/herdr-subagents/runs/<run-id>/`). One clean omission gets at most one persisted reminder; a second omission records an unconfirmed `missing_report`. Final provider errors pause in `waiting_interaction` until fixed in the pane; user `Esc` waits `abortGraceSeconds` (default 30s) before recording `child_aborted`.
- **Antigravity children:** With [Pi ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) enabled, add `"packages": ["@maxiaochao/pi-acp"]` and an `agy/...` model to a Persona.

## Tools & Commands

- **`herdr_subagents`**: dispatch `tasks[]` (`name`, `prompt`, `agent`, optional `model`/`thinking`, `label`, `concurrency`, `background`).
- **`herdr_subagents_control`**: `list` (Personas), `status` (`runId`), `history` (cursor-paged, default 10, max 50), `cancel` (`runId`), `cleanup` (`runId`).
- **`/herdr-subagents`**: `active`, `history [cursor]`, `focus <n>`, `agents`, `models`, `settings`.

## Troubleshooting

If a Persona is unavailable, inspect `/herdr-subagents settings` and its resource selectors. For rejected parallel runs, separate implementation into a foreground `worker` task with concurrency 1. An idle pane is not proof of completion: check the report in history.
