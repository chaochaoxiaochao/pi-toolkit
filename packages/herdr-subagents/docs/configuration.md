# Herdr Subagents configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) · [Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.md)

Example: [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json). Merge the fields you need into `~/.pi/agent/herdr-subagents.json`. Do not overwrite an existing file blindly.

```json
{
  "exposure": "model-only",
  "maxConcurrency": 3,
  "defaultModel": "agy/gemini-4-neon",
  "defaultThinking": "high",
  "personas": {
    "reviewer": {
      "model": "openai-codex/gpt-6.3-astra",
      "thinking": "high",
      "packages": [
        "@maxiaochao/pi-openai-account-pool",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-acp",
        "pi-web-access"
      ],
      "extensions": [
        "rtk"
      ],
      "skills": [
        "web-browser",
        "prune-redundant-logic",
        "anti-slop-comments"
      ]
    },
    "worker": {
      "model": "claude-cage/claude-sonnet-5-6",
      "thinking": "medium",
      "packages": [
        "@maxiaochao/pi-openai-account-pool",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-acp",
        "pi-web-access",
        "@maxiaochao/pi-codex-edit"
      ],
      "extensions": [
        "rtk"
      ],
      "skills": [
        "web-browser"
      ]
    },
    "explorer": {
      "model": "claude-cage/claude-sonnet-5-6",
      "thinking": "medium",
      "packages": [
        "@maxiaochao/pi-openai-account-pool",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-acp",
        "pi-web-access"
      ],
      "extensions": [
        "rtk"
      ],
      "skills": [
        "web-browser"
      ]
    }
  }
}
```

The example uses `model-only` exposure, defaults to one task at a time (`defaultConcurrency: 1`), and allows up to three concurrent read-only tasks. Every package, extension, and skill selector listed under `personas` must exist and be enabled in the parent Pi session; remove optional selectors (such as `rtk`, `pi-web-access`, or provider packages) that you do not install.

| Setting | Default | Meaning |
|---|---|---|
| `defaultConcurrency` | 1 | Parallelism when a request omits it. Capped at the maximum. |
| `maxConcurrency` | 4 | Upper bound for read-only runs. Writes still run serially. |
| `stalledWarningSeconds` | 300 | Warn about a stalled task; not a timeout. |
| `abortGraceSeconds` | 30 | Time to steer a child after Esc. |
| `exposure` | Pi default | `direct` or `model-only`. |
| `defaultModel`, `defaultThinking` | Unset | Defaults when no more specific selection exists. |
| `personas` | `{}` | Overrides keyed by Persona name. |

Use positive integers for concurrency and seconds. A task override wins over project Persona, global Persona, Persona Markdown and defaults, in that order. A model not otherwise selected falls back to the parent. For each resource list, the project list replaces the global list; `[]` clears it. Use `/herdr-subagents settings` and `/herdr-subagents agents` to check the effective values.

## Configuration & Personas

Settings merge `project (.pi/herdr-subagents.json)` → `global (~/.pi/agent/herdr-subagents.json)` → defaults (`exposure`, `defaultConcurrency`, `maxConcurrency`, `stalledWarningSeconds`, `abortGraceSeconds`, `defaultModel`, `defaultThinking`, `personas`). Custom Persona Markdown lives in `.pi/herdr-subagents/agents/<name>.md` or `~/.pi/agent/herdr-subagents/agents/<name>.md`.

| Built-in Persona | Access | Intended use |
|---|---|---|
| `worker` | `write` | Foreground, self-contained file-changing implementation |
| `explorer` | `read` | Read-only codebase investigation with `file:line` evidence |
| `reviewer` | `read` | Independent diff/design review ranked blocker to low |

### Parent Resource Loadouts

The parent Pi installation is the sole resource authority—children receive absolute local paths only and never fetch packages independently:

- `packages`: exact installed parent package names (including nested packages like `@maxiaochao/pi-codex-edit`). Includes all parent-enabled extensions, skills, prompts, and themes. Provider packages (`@maxiaochao/pi-claude-cage`, `@maxiaochao/pi-acp`) must be listed explicitly.
- `extensions`: individual enabled units (`<package-name>:<extension-id>` or bare standalone ID).
- `skills`: effective parent skill names (e.g., `web-browser`).

Selectors reject `npm:`, `git:`, URLs, versions, and filesystem paths; disabled or ambiguous selectors fail before creating a pane. Inspect configured Persona loadouts with `/herdr-subagents agents`. Children also inherit parent trust (`--approve` / `--no-approve`) and any parent extension that answers `provider-instructions:extension-request` on `pi.events`.
