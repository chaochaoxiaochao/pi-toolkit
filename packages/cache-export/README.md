# Pi Cache Export

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-cache-export)](https://www.npmjs.com/package/@maxiaochao/pi-cache-export)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#standalone-packages)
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

<details>
<summary>Watch terminal export → dashboard walkthrough (GIF)</summary>

![Running /cache_export --open in Pi and exploring the dashboard](docs/demo.gif)

</details>

## Quick start

After a model reply, enter `/cache_export --open` in Pi to inspect the latest context segment.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/docs/usage.md)

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/TESTING.md).
