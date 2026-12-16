---
name: prune-redundant-logic
description: "Delete redundant checks, impossible fallbacks, unused return values, dead options, and duplicate helpers; each deletion names what guarantees it. Use for 去重, 删除无用逻辑, 冗余检查, dead code cleanup."
---
# prune-redundant-logic

Delete code whose outcome is already decided elsewhere, and keep every check that guards a real failure path. Every removed check or fallback names its **guarantor**: the exact symbol (file and function, validator, or type rule) that makes the case impossible, and why nothing between the guarantor and the check (mutation, move or reset, unlock, `await`, callback, re-entry) can break it. No guarantor, no deletion. For a dead option, the guarantor is the repository-wide search showing no supported consumer; for duplicated helpers, it is the identical callers with the same failure semantics.

One question finds most candidates: **is this value crossing a boundary right now?** Boundaries are where data enters from code we do not control: requests, config files, CLI arguments, files on disk, another process, a vendor SDK's return values. Check there, once. Past the boundary, a second check of the same fact is redundant, and its guarantor is the boundary check.

## Scope

Pick the scope from the request: "this change", "before review", or no scope means **diff**; a named file or module means **module**; "whole repo" or "全量" means **repository**. If unclear, use the diff and say so.

- **Diff (default):** files changed since `git merge-base HEAD <base>`, where `<base>` is the default integration branch (`origin/HEAD`, else `main` or `master`), never the feature branch's own tracking upstream; plus staged, unstaged, and untracked files. Candidates are checks in changed lines and checks elsewhere that the change made redundant. On the default branch with a clean tree, ask which range to review.
- **Module:** the named files.
- **Repository:** only when asked; inspect the whole repository.
- **Delegation:** review diffs and named modules in the main session by default. Use one read-only reviewer subagent with this skill's path for a repository-wide review. For any scope too large for one pass, use up to three available reviewers and divide related work into one balanced batch per reviewer. Reviewer count follows workload, not module count. If no reviewer is available, review in the main session. Reviewers report file:line, verdict (`delete`, `bug`, `judgment`), category, and guarantor, and edit nothing. The main session checks every guarantor in the code, rejects wrong or missing ones, and makes the edits.
- **Every scope:** search for guarantors across the whole repository, not only the scope. Skip vendored, third-party, and generated code. Outside git, ask for the files.
- **Review only:** when the user asks for a review rather than edits, stop after step 2 and send the [report](#report).
- **With `anti-slop-comments`:** run this skill first. A deleted check takes its explaining comment with it; a comment that defends a check ("just in case", "to be safe") marks a candidate here.

## Procedure

1. **Inventory.** Search the scope for guard shapes in the repository's language: null and empty checks (`== nullptr`, `== nil`, `is None`, `?.`, `??`, `?:`), type probes (`get_if`, `dynamic_cast`, `instanceof`, `as?`, type assertions), `try` blocks, swallowed errors, and retry loops (`catch` returning a default or log-and-rethrow, `except: pass`, `unwrap_or`, `runCatching`, log-and-continue), `default:` and trailing `else`, re-validation of already parsed options, call sites that drop a returned `bool` or status, and helpers with the same body in several files.
2. **Classify** each hit as *delete* (guarantor verified), *keep* (see [Keep these](#keep-these)), *bug* (the guard reveals wrong behavior), or *judgment*. Edit proven deletions directly; ask the user about judgment calls and about removing public or config options.
3. **Pin behavior.** Make sure a test or recorded baseline covers the output around each deletion; if none does, add one first. Compiling is not a pin.
4. **Delete with dependents.** Remove the error constants, reason strings, struct fields, comments, and docs that only served the deleted check. Delete a test only after showing its setup builds a state no real entry point can reach; never delete a test to make the suite pass.
5. **Keep only what got simpler.** Read the diff: if a collapse (a dense ternary, a shared helper with flags) is harder to read than the branches it replaced, revert that edit.
6. **Separate bug fixes.** A bug found on the way gets its own regression test and, when committing, its own commit. Example: auditing observability guards showed model unload recorded as `lora_switch`.
7. **Regress.** Build with warnings on, run the full test suite, and compare golden outputs where they exist. A cleanup that changes output is not a cleanup.

## Delete these

The examples are C++ from one real cleanup; the categories apply in any language.

### Re-checking an upstream guarantee

- **Tell:** a callee re-validates what its only producer or the loader already rejected (a null check on a field every constructor sets, `max_context_len == 0` after the config loader refuses zero, argument checks in a private method whose only caller checked them), or several inner layers repeat the same condition instead of enforcing it once at the boundary.
- **Why:** duplicate checks for one invariant drift apart; inner ones invent errors nobody can observe.
- **Fix:** keep the check once at the boundary that owns the invariant — moving it there when inner layers repeat it under the same contract — and delete the copies. Where practical, tighten the type (pointer to reference, optional to value) so the compiler becomes the guarantor.

```cpp
// Guarantor: the HTTP handler always creates the stream before submitting the task.
// Before
if (task.stream == nullptr) {
    LOG_ERROR << "http task without stream";
    return false;
}
return task.stream->Finish(std::move(result));
// After
return task.stream->Finish(std::move(result));
```

### Probing a type that is already fixed

- **Tell:** `get_if` plus a null branch, `dynamic_cast` plus a null branch, or a presence check on a result whose type and presence the transport already enforces.
- **Why:** the fallback branch fabricates an error for a case the lower layer already turned into a hard failure.
- **Fix:** use a checked accessor (`std::get`, `opt.value()`, a narrowed binding) and delete the fabricated branch. An unchecked one (`*opt`, a raw cast) is undefined behavior on the impossible case; use it only when the type itself rules that case out.

```cpp
// Guarantor: Call() returns Ok only with a response whose type matches the request.
// Before
auto* ack = std::get_if<ConnectAck>(&*outcome.response);
if (ack == nullptr || ack->status != Code::Ok) {
    Code code = ack ? ack->status : Code::Internal;
    ...
// After
const auto& ack = std::get<ConnectAck>(*outcome.response);
if (ack.status != Code::Ok) {
```

### Fallback for an impossible failure

- **Tell:** a branch that "recovers" from a state the ownership model forbids: handling "lost ownership" in the only thread that can claim it, re-checking a lease that the same map entry just proved.
- **Why:** if the state occurred, an invariant is broken, and a quiet fallback hides it; since it cannot occur, the branch is untestable noise.
- **Fix:** delete the recovery path. If the invariant deserves a check, make it fail loudly in every build inside the callee (see [Return values nobody needs](#return-values-nobody-needs)). Never put the call itself inside `assert(...)`; it disappears under `NDEBUG`.

```cpp
// Guarantor: only the running worker moves a task to terminal.
// Before
if (!tasks.ClaimTerminal(id, &cancelled)) {
    result.code = Code::Internal;
    result.message = "terminal ownership lost";
}
// After: ClaimTerminal returns void and aborts if the task is not running.
tasks.ClaimTerminal(id, &cancelled);
```

### Return values nobody needs

- **Tell:** a function returns a `bool` or status that production callers ignore and tests only assert to be true, or a result some callers check and others silently drop.
- **Why:** an ignored result is either noise or a dropped error, and the reader cannot tell which.
- **Fix:** if no caller acts on the value, return `void` and enforce the invariant inside the callee. If callers must act on it, mark it `[[nodiscard]]` (`#[must_use]` in Rust, an errcheck-style lint elsewhere) and handle it at every call site.

### Swallowing errors that hide defects

- **Tell:** a broad `catch` or error check that logs and returns a default or empty result, `?? ""` or `getOrDefault` on a field that must exist, a result checked only to be ignored, or a retry loop that catches every error and retries deterministic or internal failures.
- **Why:** the defect surfaces later and somewhere else, masks itself as flakiness, or never surfaces.
- **Fix:** delete the fallback or blind retry so the error propagates to where it can be handled or seen. Keep fallbacks only for legitimate states at a boundary, and narrow retries to explicit transient failures (timeouts, rate limits, lock contention).

### Pass-through catch-and-rethrow

- **Tell:** an inner `catch` that logs the error and rethrows it unchanged, without adding local context, translating the error type, or cleaning up state.
- **Why:** each layer logs the same failure again, drowning the real boundary in duplicate noise without changing control flow.
- **Fix:** delete the `try`/`catch` and let the exception propagate to the outer boundary that owns logging or recovery. Keep a rethrowing `catch` only when it lets a cancellation signal (e.g. `CancellationException`) bypass a broader handler, rolls back state, releases a resource, translates the error, attaches context callers lack, or sits at a top-level boundary where no outer handler logs escaping errors.

### Try/catch that should be a return value

- **Tell:** `try`/`catch` around our own calls, around `resize`/`push_back`/`make_unique`, around a function that already returns `bool` or a status, or around a `throw` a few lines above; `catch (...)` that turns every failure into a default, `false`, or a generic 500.
- **Why:** exceptions become hidden control flow, and the broad catch hides real bugs behind the same answer as expected failures.
- **Scope:** this rule applies only to code whose own convention reports errors with return values (`bool`, status, `std::optional`, expected-style results) instead of throwing, such as the C++ code these examples come from. In a language or codebase that reports errors by throwing, keep legitimate `try`/`catch` boundaries and apply [Swallowing errors that hide defects](#swallowing-errors-that-hide-defects) and [Pass-through catch-and-rethrow](#pass-through-catch-and-rethrow) instead.
- **Fix:** for each `try` in return-value code, ask in order; the first *yes* decides:
  1. **Can the call actually throw?** Our own functions, C APIs, and functions that return a status do not: delete the `try`.
  2. **Is it a standard library exception?** (`bad_alloc`, `length_error` from `resize`/`push_back`/`make_unique`, `out_of_range` from `.at()`): delete the `try`; ordinary code does not catch these. When the size or index comes from outside, check it against a limit before the call and return an error.
  3. **Did our own code throw it?** Replace the `throw` with a return value and delete the `catch`.
  4. **Is there a non-throwing form?** (`std::from_chars` instead of `std::stoi`, `json::parse(text, nullptr, false)`, `std::filesystem` overloads taking `std::error_code`): switch to it.
  5. **Otherwise it is a boundary.** Keep exactly one `catch` only for: a third-party library that reports errors only by throwing, a plugin or user callback, or a thread entry or callback invoked by a C library, where an escaping exception kills the process. Catch as narrowly as the call allows, wrap only that call, and convert to a return value with the reason kept.

```cpp
// Before
try {
    workspace_.resize(pixels * 6);
} catch (...) {
    Release();
    return false;
}
// After: pixels is bounded by the vision model's input shape, checked before this call.
workspace_.resize(pixels * 6);
```

### Unreachable branches after a guard

- **Tell:** `found`/`have` flags and a null fallback after a condition already proved a value exists; a `break` inside a branch an earlier condition already handled.
- **Why:** every reader must re-prove the branch dead, and the extra state invites edits that revive it by accident.
- **Fix:** keep only the reachable cases and drop the bookkeeping.

```cpp
// Guarantor: frame_count > 0 here, so at least one queue is non-empty.
// Before
Queue* chosen = nullptr;
if (!urgent.empty() && (urgent_streak < kMaxStreak || normal.empty())) chosen = &urgent;
else if (!normal.empty()) chosen = &normal;
else if (!urgent.empty()) chosen = &urgent;
if (chosen == nullptr) continue;
// After
const bool take_urgent = !urgent.empty() && (urgent_streak < kMaxStreak || normal.empty());
Queue& chosen = take_urgent ? urgent : normal;
```

### Subsumed condition

- **Tell:** a condition implied by a stricter one in the same expression, such as `w % 16 != 0 || w % 32 != 0`.
- **Why:** it suggests a separate rule where there is none.
- **Fix:** keep the strictest condition.

### Dead option kept only to reject it

- **Tell:** a config field no implementation supports, kept so each implementation can return `Unsupported` for it.
- **Why:** every implementation carries a check, an error constant, and a doc line for a feature that does not exist, and new ones copy the pattern.
- **Fix:** confirm no caller, schema, deployed config, or strict parser still sends the field, then delete the field with all its checks, constants, tests, and docs.

### Duplicated helpers

- **Tell:** the same small function (time difference, status mapping, reason text) copied into several modules, or new code that re-implements a helper the repository already has.
- **Why:** copies diverge on the next fix.
- **Fix:** before keeping a new helper, search shared and adjacent modules for an existing one; when it has the same semantics, call it and delete the new copy. Extract one shared plain function from existing copies only when they share ownership and failure semantics; otherwise leave them.

## Keep these

A check stays when it guards input, timing, or callers the local code does not control:

- **Public, exported, and dynamic entry points:** library functions, plugin or ABI hooks, RPC handlers, cross-language interop, and reflected or deserialized types whose callers may live outside the repository or bypass declared non-null types (e.g. platform types, reflection deserializers). Example: the `state != Ready` check at the start of a plugin's `Run` stays; callers can race with unload.
- **External inputs and transient failures:** files on disk, requests, another process's messages, vendor return codes, and retries narrowed to explicit transient I/O or contention errors (timeouts, 429/503, lock conflicts). Example: a required model file lookup returning null stays.
- **Concurrency and timing:** cancel-versus-finish races, generation checks after reacquiring a lock.
- **Build variants:** branches live under another platform, `#ifdef`, feature flag, or template instantiation.
- **Security defense in depth:** authorization, path traversal, and privilege checks that back up an outer layer.
- **Resource limits and data-loss protection:** buffer bounds, descriptor counts, partial writes.
- **Compatibility:** code serving an older client or on-disk format still in use.

Tests, error paths, and edge-case branches go only with a named guarantor, never on looks. When unsure whether a producer is the only one, the guarantee is not proven: keep the check and say why.

## Report

Finish with:

1. Deletions: file:line, category, verified guarantor, and the dependents removed with it.
2. Kept and judgment items, each with its reason.
3. Bugs found and how each was handled.
4. Build, test, and baseline commands run, with results.
