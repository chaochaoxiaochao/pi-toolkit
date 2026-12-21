# Claude Cage usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json)

## Try it

Start the Linux Cage VM and confirm the guest CLI is ready in Workbench. Configure the three paths before setup. After the status check succeeds, select a `claude-cage/…` model with `/model`. Ask it to read a small public file from the project. File operations run on the host, not on a guest copy.

Inside Pi (sign in via Cage Workbench, not `/login`):

```text
/reload
/claude-cage-setup
/claude-cage-status
/model
```

## Key Behavior

- **Persistent stdio, zero LAN ports:** Each Pi runtime lazily owns one `cage run --claude-account auto` child (≤ 256 MiB framed NDJSON). Sends full transcript once, then incremental appends.
- **1-hour prompt-cache warming:** Start with `PI_CACHE_RETENTION=long pi` to enable verified `long: 3600` cache retention on adaptive-thinking models. User turns immediately preempt active warming without replay.
- **Strict isolation & fail-closed updates:** Credentials never leave the VM (`CLAUDE_CONFIG_DIR` / `ANTHROPIC_BASE_URL` stay guest-local). After package updates, run `/reload` and `/claude-cage-setup`; protocol or revision drift fails closed.
- **Failure handling:** Provider/billing/5-hour-limit errors keep the connection usable without replay; protocol corruption or process loss closes the connection cleanly (run `/reload` to reconnect).

## Troubleshooting

If setup rejects the service path, check the guest home directory, not the host home. After an update rerun setup before retrying the turn. Do not copy the guest login state to the host. A successful local profile check does not establish that the VM is running.
