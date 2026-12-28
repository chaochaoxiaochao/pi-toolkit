---
name: prune-redundant-logic
description: "Delete redundant checks, impossible fallbacks, pass-through wrappers, unused legacy shims, duplicate helpers, and tests that cannot fail; each deletion names its guarantor. Use for 去重, 删除无用逻辑, 冗余检查, dead code cleanup, slop audit."
disable-model-invocation: true
---
# prune-redundant-logic

Delete code whose outcome is already decided elsewhere, and keep every check that guards a real failure path. Every removed check or fallback names its **guarantor**: the exact symbol (file and function, validator, or type rule) that makes the case impossible, and why nothing between the guarantor and the check (mutation, move or reset, unlock, `await`, callback, re-entry) can break it. No guarantor, no deletion. For a dead option, wrapper, or legacy shim, the guarantor is the repository-wide proof showing no supported consumer; for duplicated helpers, it is identical callers with the same failure semantics.

One question finds most candidates: **is this value crossing a boundary right now?** Boundaries are where data enters from code we do not control: requests, config files, CLI arguments, files on disk, another process, a vendor SDK's return values. Check there, once. Past the boundary, a second check of the same fact is redundant, and its guarantor is the boundary check.

For C++ or return-value-error codebases (including the `try`/`catch`-to-return-value decision tree and worked C++ examples), read [references/cpp-examples.md](references/cpp-examples.md).

## Scope

Pick the scope from the request: "this change", "before review", or no scope means **diff**; a named file or module means **module**; "whole repo", "全量", or "slop audit" means **repository**. If unclear, use the diff and say so.

- **Diff (default):** files changed since `git merge-base HEAD <base>`, where `<base>` is the default integration branch (`origin/HEAD`, else `main` or `master`), never the feature branch's own tracking upstream; plus staged, unstaged, and untracked files. Candidates are checks in changed lines and checks elsewhere that the change made redundant. On the default branch with a clean tree, ask which range to review.
- **Module:** the named files, read in full.
- **Repository:** only when asked; read every source and test file in scope in full (no sampling). Skip vendored, third-party, and generated code.
- **Delegation & adversarial defense:** review diffs and named modules in the main session by default. For a repository-wide review, split related files into balanced read-only batches (up to three finder subagents) reporting `file:line`, category, verdict (`delete`, `bug`, `judgment`), and guarantor. Before acting on or reporting repository-wide deletion candidates, pass them to a separate read-only **defender** subagent whose sole job is to **prove each piece of code is needed**—checking config files, CLI/package entry points, build and release scripts, dynamic or string-based loading, public exports, and external consumers, not just static imports. The main session resolves disputes directly in code and performs any edits.
- **Review only:** when the user asks for an audit or report without edits, stop after verification and send the [report](#report) without modifying code.
- **With `anti-slop-comments`:** run this skill first. A deleted check takes its explaining comment with it; a comment that defends a check ("just in case", "to be safe") marks a candidate here.

## Procedure

1. **Inventory.** Inspect the scope for: null/empty checks (`== nullptr`, `== nil`, `is None`, `?.`, `??`, `?:`), type probes (`get_if`, `dynamic_cast`, `instanceof`, `as?`, type assertions), broad `try`/`catch` or retry loops, `default:` and trailing `else`, re-validation of already parsed options, ignored return values, pass-through wrappers, legacy compatibility shims, helpers with the same body in several files, and tests that cannot fail.
2. **Verify and classify.** For each hit, verify its guarantor across the whole repository (and run the defender pass for repository-wide audits), then classify as *delete* (guarantor verified, with risk `low` / `medium` / `high`), *keep* (see [Keep these](#keep-these)), *bug* (the guard reveals wrong behavior), or *judgment*. In review-only mode, stop here and report. Otherwise edit proven low-risk deletions directly and ask the user about judgment calls or removing public/config/legacy surface.
3. **Pin behavior.** Make sure a real test or recorded baseline covers the output around each deletion; if none does, add one first. Compiling is not a pin.
4. **Delete with dependents.** Remove the error constants, reason strings, struct fields, comments, and docs that only served the deleted check. Delete a test only after proving its setup builds an unreachable state or its assertion cannot fail (see [Tests that cannot fail](#tests-that-cannot-fail)); never delete a test to make the suite pass.
5. **Keep only what got simpler.** Read the diff: if a collapse (a dense ternary, a shared helper with flags) is harder to read than the branches it replaced, revert that edit.
6. **Separate bug fixes.** A bug found on the way gets its own regression test and, when committing, its own commit.
7. **Regress.** Build with warnings on, run the full test suite, and compare golden outputs where they exist. A cleanup that changes output is not a cleanup.

## Delete these

### Re-checking an upstream guarantee

- **Tell:** a callee re-validates what its only producer or loader already rejected (null check on a field every constructor sets, argument checks in a private method whose only caller checked them), or several inner layers repeat the same condition instead of enforcing it once at the boundary.
- **Fix:** keep the check once at the boundary that owns the invariant and delete inner copies. Tighten types where practical so the compiler is the guarantor.

### Probing a type that is already fixed

- **Tell:** `get_if`, `dynamic_cast`, `instanceof`, or presence checks with a fallback branch on a value whose type and presence the transport or caller already enforces.
- **Fix:** use a checked accessor or narrowed binding and delete the fabricated fallback branch.

### Fallback for an impossible failure

- **Tell:** a branch that "recovers" from a state the ownership or concurrency model forbids (handling "lost ownership" in the only owner, re-checking a lease just proven by the same entry).
- **Fix:** delete the recovery path. If the invariant deserves enforcement, fail visibly inside the callee instead of inventing fallback behavior.

### Return values nobody needs

- **Tell:** a function returns a `bool` or status that production callers ignore and tests only assert to be true, or some callers check while others silently drop.
- **Fix:** if no caller acts on the value, return `void` and enforce the invariant inside the callee; otherwise mark it required (`[[nodiscard]]`, `#[must_use]`, or lint) and handle every call site.

### Swallowing errors that hide defects

- **Tell:** a broad `catch` that logs and returns a default/empty result, `?? ""` or `getOrDefault` on a required field, or a retry loop that retries deterministic/internal failures.
- **Fix:** delete the fallback or blind retry so the error propagates. Keep fallbacks only for legitimate boundary states, and narrow retries to explicit transient failures (timeouts, rate limits, lock contention).

### Pass-through catch-and-rethrow

- **Tell:** an inner `catch` that logs and rethrows unchanged without adding context, translating the error type, or cleaning up state.
- **Fix:** delete the `try`/`catch` and let the outer boundary handle logging or recovery. Keep rethrowing catches only to bypass cancellation, roll back state, release resources, translate/enrich errors, or log at a top-level boundary.

### Unreachable branches and subsumed conditions

- **Tell:** `found`/`have` flags with a dead null fallback after a guard already proved presence; a `break` in a branch already handled; a condition implied by a stricter one (`w % 16 != 0 || w % 32 != 0`).
- **Fix:** keep only reachable cases and the strictest condition.

### Pass-through wrappers

- **Tell:** a function, class, or module whose body only forwards arguments to one callee unchanged, adding no boundary validation, ownership, abstraction, or independent lifecycle.
- **Fix:** inline callers onto the underlying callee and delete the wrapper once the repository-wide check confirms no external/public export, test seam, or DI contract depends on it.

### Dead options and unused legacy shims

- **Tell:** a config field kept only so implementations can return `Unsupported`, or a migration/compatibility branch for a format, flag, or client version nobody uses anymore.
- **Fix:** confirm no caller, schema, config, build script, or deployed/installed consumer still uses it, then delete the option or shim with all its checks, constants, tests, and docs.

### Duplicated helpers

- **Tell:** the same small function (time diff, status mapping, reason text) copied into several modules, or new code re-implementing an existing repository helper.
- **Fix:** reuse the existing helper when semantics match. Extract one shared plain function from existing copies only when they share ownership and failure semantics.

### Tests that cannot fail

- **Tell:** assertions that are always true regardless of production behavior—testing a mock's own canned return value, asserting only truthiness or no-throw without checking state/output, or constructing an unreachable state that no real entry point can produce.
- **Fix:** prove the production path is either already pinned by a real behavioral test (then delete the tautological test) or unpinned (then replace it with a test that fails red when the behavior breaks).

## Keep these

A check stays when it guards input, timing, or callers the local code does not control:

- **Public, exported, and dynamic entry points:** library functions, plugin or ABI hooks, RPC handlers, cross-language interop, and reflected/deserialized types whose callers may live outside the repository or bypass declared types.
- **External inputs and transient failures:** files on disk, requests, another process's messages, vendor return codes, and retries narrowed to explicit transient I/O or contention errors (timeouts, 429/503, lock conflicts).
- **Concurrency and timing:** cancel-versus-finish races, generation checks after reacquiring a lock.
- **Build variants:** branches live under another platform, `#ifdef`, feature flag, or template instantiation.
- **Security defense in depth:** authorization, path traversal, and privilege checks that back up an outer layer.
- **Resource limits and data-loss protection:** buffer bounds, descriptor counts, partial writes.
- **Compatibility:** code serving an older client or on-disk format still in use.

Tests, error paths, and edge-case branches go only with a named guarantor, never on looks. When unsure whether a producer is the only one, the guarantee is not proven: keep the check and say why.

## Report

Deduplicate overlapping findings so each line is counted once, then finish with:

1. Deletions (or candidates in review-only mode) grouped by category and risk (`low` / `medium` / `high`): `file:line`, removable line count, verified guarantor, and dependents removed with it.
2. Kept and judgment items (including defender-rescued items), each with its reason.
3. Real bugs found along the way and how each was handled.
4. Build, test, and baseline commands run, with results (or note review-only mode).
