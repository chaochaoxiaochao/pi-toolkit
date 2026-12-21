# Worktree usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.md)

## Try it

Start from a repository with a commit. Check `git status --short` first: uncommitted edits do not move with the session. Enter `/worktree start docs-demo` in Pi. From a shell in the repository, run `pi-worktree info docs-demo` to verify the branch and folder. Running the same command in Pi again should reuse the worktree.

- **User command:** `/worktree start <name> [--base <ref>]` forks the current persistent session into `<repo>/.worktrees/<name>` and switches immediately (original session file stays untouched).
- **Agent tool (`enter_worktree`):** calls `pi-worktree create --json`, finishes the turn, and switches cleanly after `agent_settled`; `already-active` continues without forking. See [`skills/pi-worktree/SKILL.md`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/skills/pi-worktree/SKILL.md).
- **Antigravity (Pi ACP):** answers Pi ACP's `worktree:acp-request` with the same `enter_worktree`, so AGY switches the Pi session like other models. Creation, reuse and switching run the same code.
- **Model recovery:** If Pi switches to another provider or model, Worktree refreshes the original provider once and tries to restore the selection. If that fails, you stay in the new worktree without an automatic turn. Use `/model` before continuing.

## CLI Reference

```bash
pi-worktree create [--base <ref>] [--json] <name>
pi-worktree list
pi-worktree info <name>
pi-worktree out
pi-worktree remove [--force|-f] <name> [<name> ...]
pi-worktree prune
```

- `create` is idempotent from main or linked worktrees (always places worktrees under `<main>/.worktrees/<name>`, never nested).
- `remove` prompts on dirty worktrees or branches unmerged into `main`; `--force` skips prompts while still protecting main, current, and locked worktrees.

## Troubleshooting

No settings file is required. Use `--base <ref>` for a different starting commit. `pi-worktree out` opens a shell in the main checkout; it does not move a running Pi session. Before cleanup, check the worktree is clean and merged, leave it, and use `pi-worktree remove docs-demo` from the main checkout.
