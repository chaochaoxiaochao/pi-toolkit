# Prompt cache renewal while background work runs

Status: recorded, not implemented. This note describes the problem, the current behavior, and the evidence collected on 2026-12-10/11. No code change is planned until the open decisions below are made.

## Problem

A parent session that waits for background work goes idle. Background Tasks jobs and background Herdr Subagent runs both resume the parent when they finish. If the parent's prompt cache has expired by then, the resuming request pays the full uncached price for the whole conversation, which is often several hundred thousand tokens.

Foreground waits behave differently: the parent stays inside a tool call, so Pi treats the run as active.

## How Pi 1.7 renews caches

Pi has built-in cache warming (`cacheWarming`, default `idle`). It resends the last request with a one-token output cap, records the usage as a `cache_warm` entry, and adds nothing to the conversation.

| Rule | Source in Pi 1.7 |
|---|---|
| Warm at 90% of the model's declared cache lifetime | `pi-ai/dist/cache-warming.js`, `getCacheWarmingDelayMs` |
| Warm only models that declare `promptCache` for the active retention tier | `getPromptCacheTtlMs` |
| Stop 60 minutes after the last real request while a run is active | `CACHE_WARMING_MAX_AGE_MS` |
| Stop 30 minutes after the last real request while idle | `CACHE_WARMING_MAX_IDLE_AGE_MS` |
| A planned refresh later than the limit is not scheduled at all | `pi-coding-agent/dist/core/cache-warmer.js`, `schedule()` and `onAgentSettled()` |

Extensions can only answer `warm` or `stop` through `cache_warming_decision` when Pi has already scheduled a refresh. They cannot extend either limit.

## Current coverage

| Route | Declared lifetime | Foreground wait | Idle wait for background work |
|---|---|---|---|
| Claude Cage | 1 hour (Cage publishes `long: 3600`) | Pi warms at minute 54; cache holds to about minute 114 | Pi does not warm: the first refresh (minute 54) is past the 30-minute idle limit |
| OpenAI Codex `gpt-5.6`+ / `gpt-6.x` | 30 minutes requested (`prompt_cache_options.ttl: "30m"`) | Pi warms at minutes 27 and 54 | Pi warms once at minute 27, then stops |

The Codex rows depend on a local `~/.pi/agent/models.json` override that adds `promptCache: { "long": 1800 }` to the Codex models (backup `models.json.bak-20261211102003`). Pi's built-in catalog declares no lifetime for them, so without the override Pi never warms Codex.

Background Tasks also wakes the parent model every 30 minutes while it is idle and tasks run (`PROGRESS_INTERVAL_MS` in `packages/background-tasks/extensions/background-tasks.ts`). The message says no action is required. This was added partly to keep the cache warm, but it adds a turn to the conversation each time, and its fixed 30-minute interval sits exactly on the Codex expiry boundary. Background Herdr Subagent runs have no equivalent wake.

## Evidence

### Codex keeps caches longer than requested, but not reliably

Local sessions, `gpt-6.x`, consecutive requests on a context above 20K tokens with no request in between:

| Idle gap | Cache hit (>50% read) | Samples |
|---|---|---|
| 5 to 25 min | 87% | 649 |
| 25 to 35 min | 77% | 63 |
| 35 to 60 min | 77% | 54 |
| 1 to 3 h | 44% | 67 |
| 3 to 12 h | 29% | 27 |

The server often keeps entries well past 30 minutes, but this is best effort, not a 12-hour guarantee.

### The 30-minute progress wake sometimes misses

Four recorded progress wakes on `gpt-5.6-sol` (2026-12-02/03): three read 74K to 418K from cache; one read nothing and paid 428K uncached input.

## Options considered

1. **Do nothing for Codex.** The server usually keeps the cache for the first hour; the local `promptCache` override already adds one hidden refresh at minute 27.
2. **Wake Cage only.** While idle with background work, wake the parent at 90% of the lifetime after the last cache touch (minute 54, then every 54 minutes). Stop when the wakes have cost as much as one full cache rewrite, or after a wake that misses the cache. Replace the fixed 30-minute Background Tasks wake. Cover background Herdr runs through the shared runtime in `common/toolkit-core`.
3. **Ask Pi upstream** to let extensions extend idle warming while they own pending background work. That would allow hidden refreshes with no extra conversation turns. Not pursued.

The community `cache-keepalive` plugin for Claude Code uses option 2's stop rules (budget equal to one rewrite, stop on a miss). Claude Code itself has no built-in equivalent (`anthropics/claude-code#97758`, closed as a duplicate of #95728).

## Open decisions

- Keep or remove the local Codex `promptCache` override.
- Whether to implement option 2, and whether the fixed 30-minute Background Tasks wake should be removed even without it.

## Related: first request on a new Codex session ID

OpenAI-style providers route prompt caches by session ID. A new session, such as a BTW side session or a `/fork` or `/clone` result, usually misses the parent's cache on its first request even when the prompt prefix is identical. 48 local forks of Codex sessions all started with an uncached first request (13K to 403K tokens). Sharing the parent session ID fixed the first BTW request in tests, but also shared the Codex WebSocket continuation state, so the second side request and some later parent requests missed; it was not adopted. Claude routes match by content and are not affected.
