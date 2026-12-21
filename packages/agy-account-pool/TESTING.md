# AGY Account Pool verification

From the workspace root:

```sh
npm --prefix packages/agy-account-pool test
npm --prefix packages/agy-account-pool run load-test
npm --prefix packages/acp run load-test
node scripts/pack-package.mjs ./packages/agy-account-pool --dry-run
node scripts/capture-package-media.mjs agy-account-pool
```

Unit tests use an in-memory collection. The Pi RPC test and recording need Linux, Pi, `dbus-run-session`, `gnome-keyring-daemon` and `python3-secretstorage`. Only `tests/isolated.sh` may run the seed script. It starts a private bus with a temporary HOME and synthetic accounts. No real login, quota or provider is required. The ACP load test checks live and persisted session invalidation.
