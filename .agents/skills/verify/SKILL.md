---
name: verify
description: Prove a pi-toolkit change works by running it for real, headless, from a fresh clone with test data only. Use before claiming a change is done.
---

# Verify a pi-toolkit change

`scripts/check.sh` proves the deterministic tests pass. This skill proves the changed extension or CLI actually loads and runs in Pi.

## 1. Fresh clone

Test against committed content only, so ignored local files cannot hide a missing file.

```bash
git -C "$PWD" diff --quiet || echo "commit first; the clone only sees commits"
T=$(mktemp -d) && git clone -q "$PWD" "$T/r" && cd "$T/r"
bash scripts/check.sh
```

## 2. Load what you changed

`pi -ne -e <entry>` loads one extension with no others and exits non-zero on a load error.

- A child package: `npm --prefix packages/<slug> run load-test`.
- Root-only extensions: `npm run load-test:root`.
- The full default loadout: `npm run load-test`.

## 3. Run it headless

Use print mode and an isolated agent folder, so nothing reads or writes `~/.pi/agent`:

```bash
export PI_CODING_AGENT_DIR="$T/agent" PI_OFFLINE=1
pi --approve -ne -e ./packages/<slug>/extensions/<entry>.ts -p "<prompt that exercises the change>"
```

A model call needs a credential. Use the package's mock model or fixture provider if it has one (see `packages/<slug>/TESTING.md`); do not copy real keys into `$T/agent`.

## Rules

- Test data only. Fixture credentials live in the temp folder and are fake.
- Never run `npm publish`, `./scripts/release*.sh`, or anything that pushes. They act on the real registry and remote.
- Report the exact commands and their exit codes. A skipped step is reported as skipped, not passed.
- Remove `$T` when done.
