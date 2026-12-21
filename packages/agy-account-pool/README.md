# AGY Account Pool

English · [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/README.zh-CN.md)

**Summary:** Switch Linux Antigravity CLI accounts manually with `agy-pool` or Pi’s `/agy_pool`.

**Why:** When you run out of quota, choose another saved login and continue in the same Pi conversation. No automatic retry or background watcher.

## Setup

Requires local Linux, `/usr/bin/python3` with `python3-secretstorage`, an unlocked Secret Service `login` collection and `agy` on PATH (tested with 1.5.31). SSH, file-based credentials, Desktop synchronization and custom Gemini directories are not supported.

```sh
pi install npm:@maxiaochao/pi-agy-account-pool
# For the shell command on PATH:
npm install -g @maxiaochao/pi-agy-account-pool
```

Run `agy-pool add` **before** logging into another account. Run `agy login` in a terminal for the second account, then `agy-pool add` again. Login and renewal stay with AGY.

| Shell | Pi | Action |
|---|---|---|
| `agy-pool add` | `/agy_pool add` | Save or update the current login |
| `agy-pool status` | `/agy_pool status` | List saved accounts and fetch active quota via `agy usage --json` |
| `agy-pool use` | `/agy_pool use` | Select a login or append a number or email |
| `agy-pool remove` | `/agy_pool remove` | Remove a saved copy by selection, number or email; no logout |

The switch is global. Copies stay in the login keyring, indexed by email separately for the legacy and unified slots. Save the active login before switching. Reopen existing native terminals yourself. Direct login changes outside the pool require `add` to notify ACP.

After `add` or `use`, updated Pi ACP (`agy` provider) checks `~/.gemini/pi-agy-generation` on the next turn. It starts a new native session and sends up to about 32,000 characters of recent text **to the new account**. Use `/new` first for separation. A failed switch may leave a pending marker: check `status`, then retry `use` or save the verified current login with `add`.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/docs/usage.md) · [Testing](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/TESTING.md)

![Status](https://raw.githubusercontent.com/chaochaoxiaochao/pi-toolkit/main/packages/agy-account-pool/docs/screenshot.png)
![Switch](https://raw.githubusercontent.com/chaochaoxiaochao/pi-toolkit/main/packages/agy-account-pool/docs/demo.gif)
