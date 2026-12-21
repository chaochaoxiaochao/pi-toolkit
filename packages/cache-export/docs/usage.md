# Cache Export usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.md)

## Try it

Ask two related questions in one session. Run `/cache_export ./reports/cache.html` and open the file locally. Compare the two main requests in the same context segment, then switch to **All history** to check whether a compaction or model switch coincided with a miss. A low hit rate alone does not establish the cause.

```text
/cache_export
/cache_export ./reports/cache.html
/cache_export --open
```

- Relative paths resolve against the active session `cwd`; `--open` opens the file in your browser.
- Defaults to the latest Context segment (dropdown switches to historical segments or `All history`).

## Data & Evidence Boundaries

- **Provider/Pi-reported usage only:** Hit rate is `cacheRead / (input + cacheRead + cacheWrite)`—never a live server cache probe. Main turns and auxiliary calls (`cache_warm`, compaction) stay separate.
- **Pi ACP (AGY) turns:** `api: "pi-acp"` messages use `acpTurnUsage`, AGY's sum over every model call in one Pi turn, so a row is a *turn*, not a model request. Fresh = `inputTokens` (uncached), cached read/write are separate counts, and `thoughtTokens` is shown as reasoning without being added to output. `usage.input` is only a context snapshot and is never used. A turn without complete `acpTurnUsage` is skipped and counted in a note; missing `thoughtTokens` stays `Unknown`. Turn rows are excluded from miss and streak analysis, so no prefix reuse is inferred.
- **Accurate time & non-secret logging:** Uses `message.timestamp` and `durationMs` (never file-write intervals as idle time). Only allowlisted retention/TTL enums are recorded; missing fields stay `Unknown`.
- `src/tau-assets.ts` is generated from upstream Tau and must not be edited by hand.

## Troubleshooting

No configuration file is needed. Without a path, reports go under `~/.cache/pi-cache-dashboard/`. Use a new path without spaces to avoid overwriting a report. If opening fails, use the printed path. If no usage is available, wait for a model reply that reports usage. Review the report for session metadata before sharing it.
