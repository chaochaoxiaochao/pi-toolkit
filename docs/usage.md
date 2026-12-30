# Using pi-toolkit

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) · [Example setup](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/README.md)

## Try a small change

Use a trusted, disposable Git repository with an initial commit. Start Pi in that directory. Slash commands go in the Pi editor, not your shell.

1. Ask Pi to explain a file. While it works, use `/btw What does the current function return?` for a read-only question. The side chat cannot change the file.
2. To isolate a change, use `/worktree start docs-demo` in a persistent session. Uncommitted files stay behind. Check the new working directory before editing.
3. Try the [greeting exercise](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) in that worktree. Choose a tool-capable reviewer. Read the proposed check before allowing it to run. Watch progress with `/goal status`.
4. If the goal pauses, address the reason and run `/goal resume`. Starting over with `/goal stop` followed by a new start resets the Git baseline.
5. Inspect the diff and run the check yourself before merging. Use `/cache_export` if you want a local report on usage; review it before sharing.

## Choose the right tool

- **A finite command**: ask Pi to run the test suite in the background. Use `Alt+J` for progress. No recurring poll is needed.
- **A recurring prompt**: `/schedule add 5m Summarize progress` delivers a new prompt at a turn boundary. Cancel it when no longer needed.
- **A second opinion**: use Herdr for a visible review you can steer. A Goal reviewer is instead created automatically at the end of a work round.

## Package guides

- [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.md)
- [AGY Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/docs/usage.md)
- [Background Tasks](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.md)
- [Cache Export](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/docs/usage.md)
- [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.md)
- [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.md)
- [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.md)
- [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.md)
- [OpenAI Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/docs/usage.md)
- [Pi Bot](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md)
- [Scheduler](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/docs/usage.md)
- [Worktree](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/docs/usage.md)

If a command is missing, check `pi list` and `pi config` in the terminal. Avoid installing a bundled package twice. Restart Pi after package changes.
