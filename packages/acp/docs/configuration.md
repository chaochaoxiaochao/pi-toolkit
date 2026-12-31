# ACP configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) · [Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.md)

Example: [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json). Merge the fields you need into `~/.pi/agent/acp.json`. Do not overwrite an existing file blindly.

```json
{
  "agents": {
    "agy": {
      "adapter": "antigravity",
      "command": "agy",
      "args": [
        "acp"
      ]
    }
  }
}
```

**Use only in trusted workspaces.** The adapter adds `--dangerously-skip-permissions` even with `pi --no-approve`, except under a supervisor such as Pi Bot. This file is optional. With no file, the effective entry is `agy` with the defaults below.

| Field | Meaning |
|---|---|
| `agents` | Required object when the file exists. Keys start with a lowercase letter, followed by lowercase letters, digits or hyphens. |
| `adapter` | Only `antigravity` is accepted; it is also the default. |
| `command` | Nonempty executable name or path. Default: `agy`. |
| `args` | Array of strings, default `["acp"]`. Do not include the command itself. The adapter normalizes the permission flag. |

Unknown fields are rejected. Run `/reload`, then check `/model`. The model list may first come from the cached catalog.
