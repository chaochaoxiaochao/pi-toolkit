# Codex Edit configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) · [Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.md)

Example: [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json). Merge the fields you need into `~/.pi/agent/codex-edit.json`. Do not overwrite an existing file blindly.

```json
{
  "enabled": true,
  "models": [
    "gpt-*"
  ]
}
```

The user file overrides the shipped defaults field by field. Run `/reload` after editing.

| Field | Default | Effect |
|---|---|---|
| `enabled` | `true` | Set to `false` to keep the standard editor. |
| `models` | `["gpt-5.6-*"]` | Replaces the list. Patterns match the whole model ID, without the provider. Only `*` is a wildcard. An empty list matches nothing. |

The example broadens the pattern to `gpt-*`. Only `openai-responses` and `openai-codex-responses` qualify. Check the footer after switching models.

## Use in a Herdr child

For **Herdr Subagents**, enable explicitly per Persona in `~/.pi/agent/herdr-subagents.json`:

```json
{ "personas": { "worker": { "extensions": ["@maxiaochao/pi-codex-edit:codex-edit"] } } }
```
