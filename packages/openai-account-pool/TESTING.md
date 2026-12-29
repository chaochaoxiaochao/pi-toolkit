# Testing Pi OpenAI Account Pool

Run from the repository root:

```bash
npm --prefix packages/openai-account-pool test
npm --prefix packages/openai-account-pool run load-test
node scripts/pack-package.mjs ./packages/openai-account-pool --dry-run
```

Every test runs against an isolated temporary agent directory with fixture credentials. No real token, refresh token or authorization callback URL appears in this repository, in the tests, or in the generated media.

- `tests/store-ownership.mjs` covers the credential store: unrelated provider entries survive, the lock is mutually exclusive with pi's own writes in both directions, cancelled lock waits, stale lock reclaim, a compromised lock refusing to write, single token rotation under concurrency, ownership across plain login/logout/re-enable, monotonic generations, corrupt JSON and symlink refusal, and enrollment lease recovery.
- `tests/selection.mjs` covers classification and selection: only structured `usage_limit_reached` counts as a subscription limit, a plain 429 with the same friendly wording does not, reset times are validated, and shared state ignores stale generations and late successes.
- `tests/command-completions.mjs` covers slash-command argument completion, including the real TUI regression where returning an identical completion for a fully typed `status` consumed the first Enter instead of submitting the command.
- `tests/enrollment.mjs` covers the `/codex_pool` loop: repeated continue adds more than two accounts, an existing plain login is migrated instead of replaced, ending immediately changes nothing, failures are redacted, cancelling keeps what was already saved, two processes cannot enroll at once, and status/off/remove speak in masked labels.
- `tests/subscription.mjs` checks local expiry dates, free and expired plans, invalid timestamps, bounded responses, three concurrent subscription lookups after quota display, failure isolation and cache freshness. Repeat the package tests with `TZ=Pacific/Honolulu` and `TZ=Pacific/Kiritimati` to cover opposite sides of the date line.
- `tests/usage.mjs` covers live `wham/usage` normalization and headers, OAuth refresh, sequential account queries, bounded response size and time, non-secret failures, stale-observation races, cross-process probe leases (which block only unconfirmed recovery, not an account live usage already proved available), model-scoped recovery estimates, stored exhaustion after a failed live lookup, and the immediately rendered colored status widget with loading state and line-final `●本会话`. Every HTTP path uses an injected fixture transport.
- `tests/failover-stream.mjs` runs through real pi-ai stream plumbing: one external start, no replay after output, a repaired 401, websocket-style evidence, cancellation, session-scoped preference sampling, one live-usage sweep when all accounts are locally unavailable, recovered-account selection (including a recovered account another session is probing while this session's account runs out), a single bounded and cancellable wait for another session's probe of unconfirmed recovery (early release, abandoned-lease expiry, mid-request failover, upper bound, cancellation), and exhausted-pool earliest-ready messages.
- `tests/multiprocess.mjs` spawns real child processes: two pi processes racing an expired rotating refresh token exchange it exactly once and converge on the same credential, concurrent writes from five processes lose no entry, and a valid credential is never refreshed.
- `tests/integration-login-ownership.mjs` uses the real `Models` implementation to show that a second plain login still overwrites the first, and that the pool keeps every account.
- `tests/integration-session-status.mjs` loads the production extension with Pi's real loader and runner. It verifies that fresh command contexts retain `●本会话` after quota failover in both the TUI widget and RPC text, status/use do not reinstall the session provider, a new session hides the marker until its own successful request, and shutdown clears session state. Quota and model HTTP responses use fixtures only.
- `tests/integration-removal.mjs` loads the production extension with Pi's real loader and runner, and primes Pi's real file-backed credential cache. It checks email labels from both token claim locations, cancelled confirmation, deletion by picker and email, removal of the preferred account, reference and credential persistence across restart, last-real-account cleanup when other credentials were already deleted externally, and startup reconciliation. A real Pi RPC subprocess boots with a stranded reference and verifies both cleanup and command availability. `tests/store-ownership.mjs` also checks email precedence and sanitization, partial/empty-reference repair, idempotence, and preservation of expired/malformed credentials, native login, and unrelated providers.

For a manual check, run pi with `-e ./packages/openai-account-pool/extensions/openai-account-pool.ts`, run `/codex_pool`, authorize two different ChatGPT accounts, and confirm that the same model keeps answering after the first account reports its limit. Do not exhaust a paid quota on purpose; record what was and was not executed.

Regenerate package media with:

```bash
node scripts/capture-package-media.mjs openai-account-pool
```

## Refresh review regressions

The stream fixture returns 401 and then makes forced refresh fail with a transient network error, `invalid_grant`, or cancellation. It asserts attempt counts, notices, credential-state classification, and redacted errors. `selection.mjs` also proves that emitted output blocks authentication repair. The latter ordering is an enforced policy invariant over a simulated stream; this does not claim that the native transport was observed producing a late 401 after text.
