# Herdr Subagents configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) · [Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.md)

Example: [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json). Merge the fields you need into `~/.pi/agent/herdr-subagents.json`. Do not overwrite an existing file blindly.

```json
{
  "defaultConcurrency": 1,
  "maxConcurrency": 3,
  "personas": {
    "worker": {
      "extensions": [
        "@maxiaochao/pi-codex-edit:codex-edit"
      ]
    }
  }
}
```

The example runs one task at a time by default and allows up to three concurrent read-only tasks. The `worker` selector requires Codex Edit enabled in the parent. Remove the selector if you do not use it.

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
