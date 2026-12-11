# Prompt cache renewal while background work runs

Status: implemented in Toolkit Core (unreleased). This note describes the problem, Pi's own warming, the hidden refresh the toolkit adds, and the evidence collected on 2026-12-10/11.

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
| OpenAI Codex `gpt-5.6`+ / `gpt-6.x` | 30 minutes: the documented default minimum for GPT-5.6 and later. Codex requests send no `prompt_cache_options`, and the endpoint rejects it, so the 12-hour option is unavailable | Pi warms at minutes 27 and 54 | Pi warms once at minute 27, then stops |

The Codex rows depend on a local `~/.pi/agent/models.json` override that adds `promptCache: { "short": 1800, "long": 1800 }` to all ten Codex `gpt-5.6`+ / `gpt-6.x` models (backups `models.json.bak-20261211102003` and `models.json.bak-20261211123046`). Pi's built-in catalog declares no lifetime for them, so without the override neither Pi nor the toolkit refreshes Codex. Both tiers are declared because the Codex request is the same for both, so the lifetime does not depend on `PI_CACHE_RETENTION`. A one-hour value was considered and rejected: it is outside the documented minimum, and in local sessions the saved refreshes roughly equal the extra misses between 30 and 60 minutes. OpenAI documents that a cache read extends coverage to at least 30 minutes after the read, which is what each refresh relies on ([prompt caching guide](https://developers.openai.com/api/docs/guides/prompt-caching)).

Before the hidden refresh, Background Tasks woke the parent model every 30 minutes while it was idle and tasks ran. That wake added a turn to the conversation each time, its fixed interval sat exactly on the Codex expiry boundary, and background Herdr Subagent runs had no equivalent. It has been removed.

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

## Hidden refresh in Toolkit Core

`common/toolkit-core/src/session-jobs/cache-refresh.ts` refreshes the parent's cache while the parent is idle and owns an accepted, non-foreground job: a Background Tasks shell or a background Herdr run. It uses only public extension APIs:

1. `context_with_system` followed by `before_provider_request` captures the parent's last real request and its final payload. A provider request without a preceding session context, such as compaction, is not captured.
2. At 90% of the declared lifetime after the last cache touch (the real request, an earlier refresh, or Pi's own `cache_warm`), it calls `ctx.modelRegistry.streamSimple` with Pi's `getCacheWarmingRequestOptions` (one output token, `disableContinuation`, no retries). `onPayload` swaps in the captured payload with only the output cap changed, so the prefix matches byte for byte. Providers that enforce a minimum keep it; Codex sends `max_output_tokens: 16`.
3. Usage is recorded as a `toolkit-cache-refresh` session entry. Nothing enters the conversation and the model is not woken.

If Pi's idle warming still covers the first refresh, as for Codex at minute 27, the toolkit waits a quarter of the remaining lifetime so that Pi goes first, then continues from Pi's `cache_warm` entry.

Refreshing stops, until the next real request, when:

- Pi cannot replay the request safely (`isCacheWarmingReplayable`), or the model declares no cache lifetime;
- a refresh reads less than half the prompt from cache;
- the refreshes together would cost more than one cache miss (Pi's `evaluateCacheWarming`, streaming phase);
- a refresh is due after the entry has likely expired.

It also pauses while the parent is busy or no background job remains, and resumes when a job is active again after the parent settles. A session change drops it.

There is no fallback wake. In every stop case a wake either cannot know when the cache expires or would pay for an already expired or uneconomic cache, and completion still resumes the parent.

| Scenario | Coverage |
|---|---|
| Background Tasks job, parent idle | Hidden refresh |
| Foreground (blocking) Herdr run | Unchanged: the parent stays inside a tool call, so Pi's streaming warmer keeps the cache for up to 60 minutes |
| Background Herdr run, parent idle | Hidden refresh |

A real Codex probe on `gpt-6.2-sol` replayed a captured request twice with only `max_output_tokens` changed (128000 to 16). Both replays and the following real request read 7,680 of 7,920 tokens from cache. Claude Cage is covered by offline tests of its payload envelope (`options.maxTokens`); a real Cage refresh has not been run yet.

Rejected alternatives: waking the model on a timer (adds turns and output tokens), and asking Pi upstream to extend idle warming for extensions (not pursued).

## Open decisions

- Keep or remove the local Codex `promptCache` override; without it Codex declares no lifetime and is not refreshed.
- Run a real Claude Cage refresh once quota allows.

## Related: first request on a new Codex session ID

OpenAI-style providers route prompt caches by session ID. A new session, such as a BTW side session or a `/fork` or `/clone` result, usually misses the parent's cache on its first request even when the prompt prefix is identical. 48 local forks of Codex sessions all started with an uncached first request (13K to 403K tokens). Sharing the parent session ID fixed the first BTW request in tests, but also shared the Codex WebSocket continuation state, so the second side request and some later parent requests missed; it was not adopted. Claude routes match by content and are not affected.
