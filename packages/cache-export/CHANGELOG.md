# Changelog

## 2027-01-01 - v0.1.6

- Release what changed since each package's last version; see the entries below
- Run the load check of Pi without a terminal.

## 2026-12-23 - v0.1.5

- fix edge-case bugs and prune redundant logic

## 2026-12-16 - v0.1.4

- Report AGY whole-turn token usage and distinguish it from context size
- Support Pi ACP (AGY) whole-turn usage from `acpTurnUsage`, labeled as turns rather than model requests. Context-snapshot `usage.input` and incomplete reports are skipped, never guessed; turn rows are excluded from miss and streak inference.

## 2026-12-15 - v0.1.3

- polish pi.dev metadata, bilingual README, and terminal-to-dashboard HiDPI demo

## 2026-11-27 - v0.1.2

- Improve cache miss policy, warm timing, and response-model attribution
- Record Anthropic default 5-minute and explicit 1-hour cache tiers, plus OpenAI Responses 30-minute and 12-hour prompt-cache options, while keeping mixed or unknown TTLs unknown.
- Restart possible-TTL timing from the last completed cache warm instead of suppressing expiry attribution for the rest of the request gap.
- Use Pi's effective `responseModel` for cache-route segments, model-switch attribution, and completed-warm correlation.

## 2026-10-23 - v0.1.1

- correct request timing, usage scope and historical cache evidence
- Keep mixed historical TTLs and partial one-hour writes unknown at request scope; a one-hour subset must not override mixed-policy evidence.

- Show main-request usage separately from completed cache-warm, compaction, and other auxiliary usage.
- Use message timestamps and response durations; remove universal TTL and inferred expiry propagation. Retention references are historical observations, never server expiry measurements.
- Track context edits, label segment cumulative rates, and show unreported reasoning as Unknown without plotting zero.
- Persist allowlisted cache parameters and model-policy references without prompts, cache keys, headers, URLs, or credentials.
- Resolve relative export paths against the session cwd; add deterministic, native Pi, and real Chrome regressions.

## 2026-09-30 - v0.1.0

- 从 `@maxiaochao/pi-toolkit` 提取 cache export 权威源码，支持主包捆绑和独立安装。
