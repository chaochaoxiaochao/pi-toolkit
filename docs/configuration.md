# Toolkit configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) · [Usage guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.md) · [Example setup](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/README.md)

## Scope and updates

Use `pi config` to select enabled resources. Do not edit the installed npm package: updates replace it. Merge settings into existing JSON objects rather than copying an entire directory.

- **Theme:** the installer sets `nightowl` in `~/.pi/agent/settings.json` only if no theme is selected. The example uses Pi's built-in `dark`.
- **Managed instructions:** install and update replace `AGENTS.md` and the supplied `providers/*.md` under the Pi agent directory (normally `~/.pi/agent`). Back up edits before updating. A pre-existing AGY config directory also receives rule registrations. Use project instructions for project-specific rules.
- **Side chat and message borders:** these are toolkit extensions, not standalone packages. Use `pi config` to disable one. External ACP agents cannot run `/btw`.
- **Git worktrees:** the installer copies the CLI into `~/.local/bin` and installs Bash completion. Check that directory is on `PATH`.

## Cache lifetime

```bash
PI_CACHE_RETENTION=long pi
```

This changes an existing `30m` hint to `12h` for `openai` GPT-6 family requests using `openai-responses`. It does not change `openai-codex` requests or guarantee a cache hit. Claude Cage uses the same environment switch for its own one-hour policy on supported models.

## Where to configure each feature

Follow a file link for scope, defaults and validation. Entries that show commands or tool parameters need no package-specific JSON file.

| Package | File or control |
|---|---|
| [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.md) | [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.md) |
| [Background Tasks](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.md) | [`background-tasks.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.md#configuration) |
| [Cache Export](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/docs/usage.md) | `/cache_export [path] [--open]` |
| [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.md) | [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.md) |
| [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.md) | [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.md) |
| [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) | [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md) |
| [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.md) | [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.md) |
| [OpenAI Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/docs/usage.md) | `/codex_pool` |
| [Pi Bot](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md) | [`pi-bot.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md#settings) |
| [Scheduler](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/docs/usage.md) | `/schedule add <interval> <prompt>` |
| [Worktree](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/docs/usage.md) | `/worktree start <name> [--base <ref>]` |
