# Claude Cage configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) · [Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.md)

Example: [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json). Merge the fields you need into `~/.pi/agent/claude-cage.json`. Do not overwrite an existing file blindly.

```json
{
  "executable": "/opt/example/cage",
  "config": "/etc/example/cage.json",
  "servicePath": "/example/guest-home/.local/share/pi-claude-cage/service.mjs"
}
```

**Template only: replace all three paths.** The file must contain exactly these three absolute paths. It cannot use `~` or shell variables.

| Field | Machine | What to enter |
|---|---|---|
| `executable` | Host | Installed Cage executable |
| `config` | Host | Cage configuration file for the running VM |
| `servicePath` | Guest | Absolute expansion of `$HOME/.local/share/pi-claude-cage/service.mjs` in the guest |

Use the guest home reported by Workbench, not the host home. Run `/reload`, `/claude-cage-setup`, then `/claude-cage-status`. The parser checks the paths' form, not the existence of the VM or executable.
