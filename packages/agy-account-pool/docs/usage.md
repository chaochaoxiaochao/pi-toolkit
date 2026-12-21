# AGY Account Pool usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/README.md)

## Try it

Requires local Linux, `/usr/bin/python3` with `python3-secretstorage`, an unlocked Secret Service `login` keyring and `agy` on `PATH`. SSH sessions, file-based logins, Desktop sync and custom Gemini directories are not supported.

1. Run `agy-pool add` (or `/agy_pool add` in Pi) to save the current AGY login first.
2. Run `agy login` in a terminal to sign into a second account, then run `agy-pool add` again.
3. Check saved accounts and active quota with `agy-pool status` or `/agy_pool status`.
4. Switch accounts with `agy-pool use` or `/agy_pool use` (append a number or email, or pick interactively).

```text
agy-pool add      | /agy_pool add       Save or update the current login
agy-pool status   | /agy_pool status    List saved accounts and active quota
agy-pool use      | /agy_pool use       Switch to a saved account
agy-pool remove   | /agy_pool remove    Delete a saved copy from the pool (no logout)
```

## Boundaries and ACP reconnection

- **Global switch:** Switching replaces the active AGY entry in the user's Linux `login` keyring. Reopen existing standalone `agy` terminals yourself.
- **Slot isolation:** Legacy (`antigravity`) and unified (`antigravity-unified`) logins are stored separately. You must save the active login before switching away.
- **Pi ACP handoff:** `add` and `use` write a new marker to `~/.gemini/pi-agy-generation`. On the next turn, Pi ACP's default `agy` provider restarts `agy acp`, skips resuming or forking the old account's native session, and sends up to ~32,000 characters of recent text to the new account. Run `/new` first if you do not want to share history across accounts.
- **Direct logins outside the pool:** If you run `agy login` directly later, run `agy-pool add` so the pool copy and ACP generation marker stay in sync.

## Troubleshooting

- **Incomplete switch (`pending`):** If a keyring write fails mid-switch, `~/.gemini/pi-agy-generation` stays `pending` and Pi ACP refuses to resume the old session. Run `agy-pool status` to confirm which account is active, then retry `agy-pool use` or confirm the active login with `agy-pool add`.
- **Locked keyring or missing dependency:** Unlock the Linux `login` keyring and verify `/usr/bin/python3 -I -c "import secretstorage"` succeeds.
