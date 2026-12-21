# Example: a local development setup

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) · [Usage guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md)

This is a set of independent examples, not a profile to import. Pick only the files for packages you installed. The first four show one workflow; the last two are optional integrations and are not required to try it.

| Example file | Purpose | Reference |
|---|---|---|
| [`settings.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/settings.json) | Keep the dark theme without changing other preferences. | [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) |
| [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json) | Enable patch editing for matching GPT models. | [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.md) |
| [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json) | Default to serial execution, allow three read-only tasks and give the worker Codex Edit. | [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.md) |
| [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) | Recommend an interview reviewer. Verify its availability; existing goals keep their own reviewer. | [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md) |
| [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json) | Optional. Requires a signed-in external CLI. Trusted workspaces only. | [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.md) |
| [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json) | Optional. All three paths are illustrative. Replace them before use. | [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.md) |

## Try the workflow

1. Back up existing settings. Merge only the desired keys into the same filenames under `~/.pi/agent/`. Do not replace the whole settings file or copy authentication data. Restart Pi.
2. Check the theme. Choose a matching model and verify `editor: apply_patch`. In Herdr, check `/herdr-subagents settings` and `/herdr-subagents agents`. Without Codex Edit, omit the worker extension selector.
3. Try the [Goal example](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) in a disposable repository. The example references a public model ID, not a subscription. Use a tool-capable model available to you. Review the check before execution.
4. If an integration fails, undo just its changes, reload and check again. The ACP example always enables permission skipping; a VM template does not create a VM.

## What is checked

From the repository root with dependencies installed, run the command below. It uses temporary directories and real configuration loaders, not a live login, a paid request or a connection to your VM.

```bash
node --experimental-strip-types tests/package-guides.mjs
```
