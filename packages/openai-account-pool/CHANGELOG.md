## 2027-01-01 - v0.1.13

- Release what changed since each package's last version; see the entries below
- Show plan, subscription expiry and renewal status in `/codex_pool status`. The TUI displays updated quota before subscription lookups finish.

## 2026-12-23 - v0.1.12

- fix edge-case bugs and prune redundant logic

## 2026-12-15 - v0.1.11

- polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-11-05 - v0.1.10

- Reuse confirmed recovered accounts and wait once for concurrent recovery probes
- Do not let another session's probe lease block an account whose recovery live usage or a successful request already confirmed. An exhausted session now switches back to it instead of reporting "另一个进程正在重试".
- When only another process's probe of unconfirmed recovery blocks the request, wait once for that probe (bounded by the 30-second lease, cancellable, with a notice) and then select again, instead of failing immediately. Delivered output is still never replayed.

## 2026-10-23 - v0.1.9

- classify forced refresh failures and prevent output replay
- Classify initial and post-401 refresh failures through one policy path. Transient network failures do not switch accounts or claim invalid authorization.
- Block same-account authentication repair once output has been delivered, as well as cross-account failover.
- Add isolated transient-refresh, invalid-grant, cancellation, and emitted-output policy regressions.

## 2026-10-23 - v0.1.8

- fix stranded account-pool references after removal and recover email labels
- Remove stale membership alongside the last real account instead of leaving an unusable `openai-codex` reference. Reconcile missing credentials on startup, report the cleanup, and forget their state/preferences without deleting existing credentials.
- Recover account emails from root-level access-token claims as well as profile claims, including existing accounts in removal and preference pickers.
- Add production-extension removal regression checks with Pi's real credential cache, cancellation, reference updates, restarts, and last-account cleanup.

## 2026-10-14 - v0.1.7

- fix the session account marker after successful requests and failover
- Fix the missing `●本会话` marker after successful requests and quota failover by keying account state and provider installation by session ID, not transient extension context objects. Status and preference commands no longer reset the session's provider or sampled preference.
- Add production-extension regression coverage using Pi's real loader, runner, fresh command contexts, TUI/RPC status, new-session isolation, and shutdown cleanup.

## 2026-10-14 - v0.1.6

- clarify deterministic priority and session account status
- Keep deterministic account priority while replacing the temporal `★下次` / `●当前` labels with the independent `★首选` / `●本会话` facts; automatic mode now visibly treats account #1 as the first priority.

## 2026-10-14 - v0.1.5

- make the current-account marker session-local and hide it until the session uses Codex
- Make `●当前` session-local: hide it until this Pi session successfully uses a pooled Codex account instead of showing another session's global history.

## 2026-10-14 - v0.1.4

- hide the redundant next-session marker when it matches the current account
- Hide the redundant `★下次` status marker when the next-session preference is already the current account.

## 2026-10-14 - v0.1.3

- defer account preference changes to new sessions for prompt-cache stability
- Make `/codex_pool use` a global next-session preference: existing sessions keep their sampled account for prompt-cache stability, new sessions and subagents read the updated choice, and status marks it as `★下次` separately from `●当前`.

## 2026-10-14 - v0.1.2

- document that toolkit 0.11.9 was the last version to embed this package
- Add the toolkit compatibility statement to Install, and limit the double-registration warning to toolkit 0.11.9 and earlier, which were the last versions to embed this package.

## 2026-10-14 - v0.1.1

- publish the initial OpenAI Codex account pool and fix coordinated initial-release detection

## 2026-10-14 - v0.1.0

- add OpenAI Codex account pooling with safe quota failover and live usage status
- add multi-account failover for the openai-codex provider
- Add `/codex_pool` with a continue/end loop that adds any number of ChatGPT accounts through the native OAuth flow and keeps an existing single login.
- Switch accounts on proven subscription limits or proven authorization failures only, before any output reaches the conversation.
- Share cooldown and probe state between pi processes in the same agent directory, and keep auth.json authoritative for credentials.
- Show live per-account Codex usage and the last successful account, recover locally cooled accounts with one bounded usage sweep, and report the earliest server-stated recovery time.
- Keep usage recovery race-safe across processes with freshness-guarded state updates, probe leases, bounded private-endpoint reads, model-scoped estimates, and non-secret failure codes.
- Show `/codex_pool status` in a temporary colored panel above the editor that appears immediately, displays cached state, refreshes live quota in the background, and removes itself after 15 seconds; keep non-TUI text output and place `●当前` at the end of the account line.
- Stop returning an identical argument completion after a subcommand is fully typed, so one Enter submits `/codex_pool status` instead of merely accepting `status`.
