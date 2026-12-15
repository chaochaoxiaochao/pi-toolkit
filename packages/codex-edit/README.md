# Pi Codex Edit (`apply_patch`)

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-codex-edit)](https://www.npmjs.com/package/@maxiaochao/pi-codex-edit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/package.json)

Model-aware editing for Pi: automatically switches to `editor: apply_patch` for GPT/Codex models while keeping native `edit` for all other models.

**Why:** Codex models are trained for OpenAI's `apply_patch` format and fail more often with generic search-and-replace. Automatic model routing with in-memory preflight improves edit reliability without changing non-Codex workflows.

![Annotated bottom-left switch from editor: edit to editor: apply_patch with multi-hunk diff](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
pi install npm:@maxiaochao/pi-codex-edit
pi update npm:@maxiaochao/pi-codex-edit
```

## Demo

<details>
<summary>Watch model switch (editor: edit → editor: apply_patch) & patch diff (GIF)</summary>

![Switching non-Codex to Codex model, bottom-left footer change, and apply_patch diff](docs/demo.gif)

</details>

- Supports `Add File`, `Delete File`, `Update File` (multi-hunk & sequential updates), and `Move to` (preserving executable bits).
- Full in-memory preflight rejects workspace escapes, unsafe symlinks, path conflicts, and ambiguous or stale hunks before touching disk.

## Configuration

Override defaults in `~/.pi/agent/codex-edit.json` (survives updates; run `/reload` after editing):

```json
{
  "enabled": true,
  "models": ["gpt-5.6-*", "gpt-5.7-*"]
}
```

Active when `enabled` is true, `model.api` is `openai-responses` or `openai-codex-responses`, and `model.id` matches any pattern in `models` (default `["gpt-5.6-*"]`).

For **Herdr Subagents**, enable explicitly per Persona in `~/.pi/agent/herdr-subagents.json`:

```json
{ "personas": { "worker": { "extensions": ["@maxiaochao/pi-codex-edit:codex-edit"] } } }
```

## Benchmarks & Testing

First-attempt edit success improved from **85% → 95%** (20-case) and **91.25% → 92.00%** (100-task, zero local regressions). See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/TESTING.md) and [docs/test-report.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/test-report.md).
