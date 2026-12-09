---
name: prune-redundant-logic
description: "Remove logic that cannot change behavior: checks an upstream already guarantees, fallbacks for impossible failures, unreachable branches, subsumed conditions, dead options, and duplicated helpers. Use for 去重, 删除无用逻辑, 冗余检查, redundant guard, dead code, or cleanup refactors; also when reviewing defensive code."
allowed-tools: Read, Write, Edit, Glob, Grep, Bash
---
# prune-redundant-logic

Delete code whose outcome is already decided elsewhere, and keep every check that guards a real failure path. The hard part is the judgment, so every deletion names its **guarantor**: the exact function, validator, or type rule that already makes the case impossible. No guarantor, no deletion.

Comment-only cleanup belongs to `anti-slop-comments`; this skill changes logic and must keep behavior.

## Procedure

1. **Inventory.** Grep the scope for guard shapes: `== nullptr`, `get_if`, `has_value()`, `if (!ok) return`, `default:`, trailing `else`, re-validation of loaded options, and helpers with the same body in several files.
2. **Classify each hit** as *delete* (guarantor found), *keep* (see [Keep these](#keep-these)), or *bug* (the guard reveals wrong behavior). List them with file:line and the guarantor before editing; ask the user when a hit is a judgment call.
3. **Delete with dependents.** Remove the error constants, reason strings, struct fields, tests, and docs that only served the deleted check. A test that only exercised the impossible path goes too.
4. **Fix bugs separately.** A bug found during cleanup gets its own commit with a regression test; never fold it into the refactor commit.
5. **Regress.** Build with warnings on, run the full test suite, and compare outputs where the project has golden baselines. A cleanup that changes output is not a cleanup.

## Delete these

Each entry: **Tell** (the pattern), **Why** (why it is dead), **Fix**, then a real example.

### Re-checking an upstream guarantee

- **Tell:** a callee re-validates what its only producer or the loader already rejected: a null check on a field the constructor always sets, `max_context_len == 0` after the package loader refuses zero, argument checks in a private method whose single caller already checked them.
- **Why:** two checks for one invariant drift apart; the inner one invents an error code nobody can observe.
- **Fix:** keep the check at the boundary that owns the invariant, delete the copy.

```cpp
// Before: HTTP tasks are created only with a chat_stream (guarantor: task factory).
if (task.chat_stream == nullptr) {
    AI_LOGE("result") << "http task without chat stream";
    return false;
}
return task.chat_stream->Finish(std::move(terminal));
// After
return task.chat_stream->Finish(std::move(terminal));
```

### Probing a type that is already fixed

- **Tell:** `get_if` + null branch, `dynamic_cast` + null branch, or `has_value()` checks on a result whose type or presence the transport already enforced.
- **Why:** the fallback branch fabricates an error (`InternalError`, "handshake rejected") for a case the protocol layer already turned into a hard failure.
- **Fix:** use the asserting accessor (`std::get`, `*opt`) and delete the fabricated branch.

```cpp
// Guarantor: Connection rejects any ack whose index != ExpectedAckIndex(request).
// Before
auto* ack = std::get_if<wire::ConnectAck>(&*outcome.response);
if (ack == nullptr || ack->status != SdkCode::Ok) {
    SdkCode code = ack ? ack->status : SdkCode::InternalError;
    ...
// After
const auto& ack = std::get<wire::ConnectAck>(*outcome.response);
if (ack.status != SdkCode::Ok) {
```

### Fallback for an impossible failure

- **Tell:** a branch that "recovers" from a state the ownership model forbids: re-checking a lease that the same map entry just proved, handling "lost terminal ownership" in the only thread that can claim it.
- **Why:** if the state really occurred it would be a broken invariant, and a silent fallback hides it; since it cannot occur, the branch is untestable noise.
- **Fix:** delete it. If the invariant is worth asserting, assert loudly; never degrade silently.

```cpp
// Before: only the running worker claims the terminal state.
if (!tasks_.ClaimTerminal(request_id, &cancelled)) {
    result.code = RuntimeCode::InternalError;
    result.message = "task terminal ownership lost";
    ...
}
// After
tasks_.ClaimTerminal(request_id, &cancelled);
```

### Unreachable branches after a guard

- **Tell:** flags like `have`/`found` and `if (chosen == nullptr) continue;` after the loop already proved the queue is non-empty; an `if (closing) break;` inside a branch that an earlier condition already handled.
- **Why:** the reader must re-prove each branch is dead; the extra state invites future edits that make it live by accident.
- **Fix:** collapse to the reachable cases and drop the bookkeeping variables.

```cpp
// Guarantor: tx_frames_ > 0 here, so at least one queue is non-empty.
// Before: three-way if with a nullptr fallback and a `have` flag.
// After
std::deque<OutFrame>* chosen =
    !urgent_.empty() && (urgent_since_regular_ < 8 || regular_.empty()) ? &urgent_ : &regular_;
```

### Subsumed condition

- **Tell:** a condition implied by a stricter one in the same expression: `!IsPatchAligned(w, h) || w % (kPatch * kMerge) != 0 || ...`.
- **Why:** it suggests a separate rule exists where there is none.
- **Fix:** keep the strictest condition only.

### Dead option kept only to reject it

- **Tell:** a config field that no runtime supports, kept so every plugin can return `Unsupported` for it (`keep_history`, deployment-level `system_prompt`).
- **Why:** each plugin carries a check, an error constant, and a doc line for a feature that does not exist; new plugins copy the pattern.
- **Fix:** delete the field and all its checks, constants, tests, and docs together. Check how the reference APIs model it first (OpenAI, vLLM, and Ollama carry the system prompt in `messages`, so no field is needed).

### Duplicated helpers

- **Tell:** the same small function (time diff, status mapping, reason formatting) copied into several modules.
- **Why:** copies diverge on the next fix.
- **Fix:** extract to one shared header **only** when the copies share ownership and failure semantics; otherwise leave them. Do not build a framework to save lines.

## Keep these

A check stays when it guards input or timing the local code does not control. Real examples that survived the same review:

- **State checks on public entry points:** `if (state_ != RuntimeState::Ready)` in `Run` stays; callers are external and can race with unload.
- **Required external inputs:** `FindArtifact("llm_model") == nullptr` stays; the package comes from disk, not from code we control.
- **Protocol input from another process**, field ranges, sizes, and versions (`protocol_version`, `session_id == 0`).
- **Concurrency and timing:** cancel-vs-finish races, generation checks after reacquiring a lock.
- **Resource limits and data-loss protection:** buffer bounds, fd counts, partial-write handling.
- **Compatibility:** code serving an older client or on-disk format still in use.

When unsure whether a producer is the only one, it is not proven: keep the check and say why.

## Bugs a guard reveals

Reading every branch closely surfaces real defects. Example: while auditing observability guards, model unload turned out to be recorded as `lora_switch`. Fix such a bug in its own commit with a test, then continue the cleanup.

## Checklist

- [ ] Every deletion names its guarantor (file and function).
- [ ] No deleted check guarded external input, concurrency, resource limits, data loss, or compatibility.
- [ ] Constants, fields, tests, and docs that served only the deleted logic are gone too.
- [ ] Bugs found along the way are in separate commits with regression tests.
- [ ] Build is warning-free and the full test suite plus output baselines match.
