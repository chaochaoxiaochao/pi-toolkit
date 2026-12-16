# Pi Cache Export

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-cache-export)](https://www.npmjs.com/package/@maxiaochao/pi-cache-export)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/package.json)

Export any Pi session into a self-contained offline [Tau](https://github.com/huggingface/tau)-style HTML cache dashboard (`/cache_export`) showing hit rates, miss causes, and context segments.

**Why:** Prompt-cache drops are hard to spot in terminal logs. Adapting Tau's single-file dashboard lets one command open an interactive offline breakdown of every hit, miss, model switch, and compaction.

![Cache Export interactive HTML dashboard](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
pi install npm:@maxiaochao/pi-cache-export
pi update npm:@maxiaochao/pi-cache-export
```

## Usage & Demo

```text
/cache_export
/cache_export ./reports/cache.html
/cache_export --open
```

<details>
<summary>Watch terminal export → dashboard walkthrough (GIF)</summary>

![Running /cache_export --open in Pi and exploring the dashboard](docs/demo.gif)

</details>

- Relative paths resolve against the active session `cwd`; `--open` opens the file in your browser.
- Defaults to the latest Context segment (dropdown switches to historical segments or `All history`).

## Data & Evidence Boundaries

- **Provider/Pi-reported usage only:** Hit rate is `cacheRead / (input + cacheRead + cacheWrite)`—never a live server cache probe. Main turns and auxiliary calls (`cache_warm`, compaction) stay separate.
- **Pi ACP (AGY) turns:** `api: "pi-acp"` messages use `acpTurnUsage`, AGY's sum over every model call in one Pi turn, so a row is a *turn*, not a model request. Fresh = `inputTokens` (uncached), cached read/write are separate counts, and `thoughtTokens` is shown as reasoning without being added to output. `usage.input` is only a context snapshot and is never used. A turn without complete `acpTurnUsage` is skipped and counted in a note; missing `thoughtTokens` stays `Unknown`. Turn rows are excluded from miss and streak analysis, so no prefix reuse is inferred.
- **Accurate time & non-secret logging:** Uses `message.timestamp` and `durationMs` (never file-write intervals as idle time). Only allowlisted retention/TTL enums are recorded; missing fields stay `Unknown`.
- `src/tau-assets.ts` is generated from upstream Tau and must not be edited by hand.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/TESTING.md).
