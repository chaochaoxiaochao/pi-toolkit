# C++ and return-value-error examples

Read this reference when auditing C++ or codebases whose own convention reports errors with return values (`bool`, status, `std::optional`, expected-style results) instead of throwing.

## Try/catch that should be a return value

- **Tell:** `try`/`catch` around our own calls, around `resize`/`push_back`/`make_unique`, around a function that already returns `bool` or a status, or around a `throw` a few lines above; `catch (...)` that turns every failure into a default, `false`, or a generic 500.
- **Why:** exceptions become hidden control flow, and the broad catch hides real bugs behind the same answer as expected failures.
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

## Worked C++ reductions

### Re-checking an upstream guarantee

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

### Unreachable branches after a guard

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
