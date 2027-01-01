# Changelog

## 2027-01-01 - v0.5.6

- Release what changed since each package's last version; see the entries below
- Describe the load check of Pi without a terminal.

## 2026-12-28 - v0.5.5

- Make review/cleanup skills manual, narrow pi-worktree trigger, and audit over-broad triggers

## 2026-12-23 - v0.5.4

- fix edge-case bugs and prune redundant logic

## 2026-12-15 - v0.5.3

- Retry provider availability once when Pi falls back during a worktree switch
- Restore the original provider and model after a session switch, or pause before sending a follow-up.

## 2026-12-15 - v0.5.2

- Expose enter_worktree to Pi ACP so Antigravity sessions switch into worktrees
- Answer Pi ACP's `worktree:acp-request` with the same `enter_worktree` tool, so Antigravity sessions switch into the worktree like other models.

## 2026-12-15 - v0.5.1

- polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-11-03 - v0.5.0

- Support sibling creation, preserve active sessions and safely resolve force removal by Git registration
- Add `remove --force` / `-f` to skip dirty/unmerged prompts while retaining main/current/locked guards and stop-on-error batch semantics.
- Detect untracked submodule files and confirm unmerged detached HEADs before removal.

- Allow linked-worktree creation from the caller’s HEAD and retain source sessions when forking.
- Continue without termination or session replacement when already active, including nested directories.
- Resolve info/removal through Git registration, including external slash-named branches; protect main/current/locked worktrees and use main consistently for merge confirmation.

## 2026-10-27 - v0.4.2

- support removing multiple worktrees in order
- Allow removing multiple worktrees in order, retaining individual safety confirmations and stopping on failure.

## 2026-10-23 - v0.4.1

- return the worktree root from already-active nested directories
- Return Git's canonical worktree root for already-active create calls made from a nested directory; preserve the dirty flag.

## 2026-10-12 - v0.4.0

- Replace CLI start and prepare with the create-only command
- replace the CLI `start` and `prepare` commands with one idempotent `create` command that never launches Pi

## 2026-10-09 - v0.3.2

- continue Agent tasks automatically after switching into a worktree

## 2026-10-09 - v0.3.1

- show a persistent in-conversation confirmation after switching worktrees

## 2026-10-09 - v0.3.0

- automatically move Agent conversations into prepared worktrees without external Harness support
- 修复 `enter_worktree` 只创建目录却不切换的问题；现在 Extension 会在 `agent_settled` 后自动 fork 并切换当前会话，不再依赖外部 Harness 消费协议。
- 移除 v0.2.0 的 `pi-worktree/switch-request` 常量及 `kind/version/action/sessionFile` 输出字段；自定义 Harness 若曾消费该协议，需要改用 Extension 内置自动切换。

## 2026-10-09 - v0.2.0

- add current-session worktree switching for users, Agents, and SDK Harnesses
- 新增 `/worktree start` 用户命令，在当前 Pi 界面中把持久会话 fork 并切换到 worktree。
- 新增 `enter_worktree` Agent Tool 和 `pi-worktree/switch-request` Harness 协议。
- 新增幂等的 `pi-worktree prepare --json` 机器接口，安全处理创建、挂载、复用、dirty 和 stale 状态。

## 2026-09-30 - v0.1.0

- 将 pi-worktree CLI、bash completion 和 Pi skill 合并为可独立安装的子包。
