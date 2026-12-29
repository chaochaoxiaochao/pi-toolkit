# Pi OpenAI Account Pool

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-openai-account-pool)](https://www.npmjs.com/package/@maxiaochao/pi-openai-account-pool)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/package.json)

Pool multiple ChatGPT Plus/Pro OAuth accounts behind Pi's built-in `openai-codex` provider (`/codex_pool`) with automatic quota and auth failover.

**Why:** Heavy Codex sessions frequently hit single-account limits mid-task. Storing your own authorized accounts side by side in `auth.json` lets Pi fail over automatically before output begins—same session, same model, zero replayed text.

![Real /codex_pool status colored panel with cooldown and preferred markers](docs/screenshot.png)

## Install & Update

Not bundled in `@maxiaochao/pi-toolkit`—install freely alongside it. Stays inactive until you enroll an account via `/codex_pool`.

```bash
pi install npm:@maxiaochao/pi-openai-account-pool
pi update npm:@maxiaochao/pi-openai-account-pool
```

## Commands & Demo

<details>
<summary>Watch /codex_pool status & account switch walkthrough (GIF)</summary>

![/codex_pool status and use interactive demo](docs/demo.gif)

</details>

## Quick start

Run `/codex_pool` for interactive setup. Use `/codex_pool status` to check availability, plan, local expiry date and automatic renewal when ChatGPT reports them.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/docs/usage.md)

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/TESTING.md).
