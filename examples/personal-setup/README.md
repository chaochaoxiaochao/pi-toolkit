# Example: a local development setup

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) · [Usage guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md)

This directory is a sanitized reference of a full `~/.pi/agent/` configuration. Merge only the files and keys that match the packages and tools you installed.

| Example file | Purpose | Reference |
|---|---|---|
| [`settings.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/settings.json) | Dark theme, default model/thinking, compaction, retries, notices, `codemode`, and installed package list (including optional third-party packages). | [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) |
| [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json) | Enable patch editing for matching GPT models. | [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.md) |
| [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json) | `model-only` exposure, up to three concurrent read-only tasks, and `reviewer`/`worker`/`explorer` persona loadouts. | [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.md) |
| [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) | Recommend `openai-codex/gpt-6.3-astra` (`medium` thinking) for interview reviews. Existing goals keep their own reviewer. | [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md) |
| [`models.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/models.json) | Context window and prompt cache overrides for `openai-codex` and `claude-cage` models. | [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) |
| [`web-search.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/web-search.json) | Optional. Eagerly activate built-in web search tools. | [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) |
| [`mcp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/mcp.json) | Optional. `tldraw` remote MCP and a `rea` stdio template with placeholder tool paths. | [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) |
| [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json) | Optional. Requires a signed-in external CLI. Trusted workspaces only. | [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.md) |
| [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json) | Optional. All three paths are illustrative. Replace them before use. | [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.md) |

## What is handled elsewhere

- **Managed instructions:** `pi install npm:@maxiaochao/pi-toolkit` installs and updates `~/.pi/agent/AGENTS.md` and `~/.pi/agent/providers/*.md` automatically from `global/`, so they are not duplicated here.
- **Optional third-party items:** `settings.json` lists third-party packages (`pi-web-access`, `@plannotator/pi-extension`, `pi-provider-volcengine-codingplan`), and `herdr-subagents.json` references the optional standalone `rtk` extension and `pi-web-access`. Remove any package, extension, or skill you do not install.
- **Excluded machine state:** credentials (`auth.json`, `mcp-auth.json`, account pools), `deviceId`, `extensionChangelogVersions`, workspace trust paths (`trust.json`), private providers, sessions, and caches are intentionally omitted.

## Try the workflow

1. Back up existing settings. Install the packages you want with `pi install`, then merge only the needed keys into the same filenames under `~/.pi/agent/`. Do not copy authentication data. Replace placeholder paths in `claude-cage.json` and `mcp.json`, and adjust model IDs to providers available to you. Restart Pi.
2. Check the theme and defaults. Choose a matching GPT model and verify `editor: apply_patch`. In Herdr, check `/herdr-subagents settings` and `/herdr-subagents agents`. Remove any parent package or extension selector (such as `rtk` or optional provider packages) that is not enabled in your parent Pi session.
3. Try the [Goal example](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) in a disposable repository. The example references a public model ID, not a subscription. Use a tool-capable model available to you. Review the check before execution.
4. If an integration fails, undo just its changes, reload and check again. The ACP example always enables permission skipping; a VM template does not create a VM.

## What is checked

From the repository root with dependencies installed, run the command below. It uses temporary directories and real configuration loaders, not a live login, a paid request or a connection to your VM.

```bash
node --experimental-strip-types tests/package-guides.mjs
```
