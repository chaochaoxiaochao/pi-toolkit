---
name: architecture-audit
description: "Audit a codebase feature by feature for tight coupling, SSOT violations, and maintainability debt, and output a read-only issue list with code evidence. Use for 架构视角排查, 耦合严重, 违反 SSOT, 可维护性差, 逐功能排查, architecture audit."
---

# architecture-audit

Audit a repository or subsystem **feature by feature** along three architectural axes:

- **Coupling**: hidden cross-feature dependencies, cyclic/bidirectional wiring, leaked layers, or god orchestrators.
- **SSOT**: duplicated sources of truth, split ownership, or parallel state/config/contracts that can drift.
- **Maintainability**: change amplification, mixed responsibilities, untestable seams, half-migrated paths, or opaque lifecycles.

This skill reports a prioritized issue list and edits nothing. Do not invent subjective numeric scores (such as 0–100 health ratings); rank findings with severity levels and verifiable structural facts.

## 1. Pin scope and inventory features

- **Scope:** default to the **whole repository**, or the named package/subsystem when the user narrows it. Skip vendored, third-party, and generated files unless their generation or ownership boundary is broken.
- **Feature inventory:** list every real feature from entry points (manifests, packages, extensions, CLI commands, HTTP/RPC routes, background jobs, UI panels) rather than raw directory names. Record the inventory so every feature is accounted for.
- **Trace each feature end to end:** entry point → core logic → state/config/contracts → collaborators → I/O, persistence, or UI surfaces.
- **Delegation:** audit a single package or small repository in the main session. For a large multi-feature codebase, split features into balanced batches across up to three read-only subagents (`research` or read-only `reviewer`). Each subagent audits its assigned features and edits nothing; the main session verifies every cited `file:line`, reconciles cross-feature coupling and shared SSOT splits, and writes the final report.

## 2. Audit each feature on three axes

### Coupling

Look for structural dependencies that prevent changing, testing, or deleting one feature without breaking others:

- **Private reach-through:** a feature imports another feature's internals, storage format, DOM/TUI details, or undocumented globals instead of a narrow interface.
- **Cycles and shared mutable state:** two or more features mutate shared state or depend on each other's initialization/teardown order.
- **Layer leakage:** transport, CLI parsing, UI rendering, or vendor SDK types embedded inside core domain logic.
- **God hub / shotgun surgery:** one central orchestrator knows every feature's internals, or adding/changing one feature requires lockstep edits across unrelated modules.

### SSOT (Single Source of Truth)

Look for facts, rules, or state that have more than one authoritative home:

- **Duplicated contracts and registries:** schemas, enums, command/tool lists, defaults, or validation rules maintained manually in multiple files that drift apart.
- **Split ownership:** two modules both mutate or decide the same lifecycle, cache, or configuration without one clear owner.
- **Parallel mirrors:** hand-maintained copies of derived data, manifests, or runtime rules that could be derived or enforced from one source.
- **Separate cleanup from redesign:** tag purely local duplicate helpers or redundant inner checks (behavior-preserving deletions with a clear existing authority) as `prune-redundant-logic` handoffs; keep structural ownership splits here.

### Maintainability

Look for structural drag that slows safe evolution:

- **Divergent change and tangled flows:** modules or functions that mix unrelated reasons to change, deep flag/state branching, or implicit ordering invariants.
- **Untestable seams:** hard-coded I/O, clocks, network calls, or global singletons that block fast deterministic tests.
- **Parallel generations and shallow wrappers:** half-finished migrations leaving old and new paths active together, or pass-through layers that add indirection without hiding complexity.
- **Special-case creep (wrong altitude):** feature-specific bandaids layered onto shared infrastructure instead of fixing the underlying mechanism or boundary.
- **Opaque failure and lifecycle paths:** uncleaned timers/processes/listeners, partial writes, or swallowed cross-module errors that hide real defects.

## 3. Finding rules

- **Evidence first:** cite every involved `file_path:line_number` (all sides of a coupling or SSOT split), the affected feature(s), a concrete change-cost or failure scenario, and verifiable structural counts where relevant (for example: `3 independent registries`, `4 coupled modules`).
- **Severity scale** (shared with `code-review`):
  - `blocker`: active data-loss, drift, or architectural deadlock blocking safe changes.
  - `high`: severe coupling or SSOT split that regularly causes regressions or multi-module shotgun edits.
  - `medium`: localized maintainability drag or leaky seam slowing changes and testing.
  - `low`: minor structural friction worth fixing when touching the area.
- **Stay architectural:** omit single-line naming nitpicks, formatting, and comment style. Report no finding without verified code evidence.
- **Deduplicate cross-cutting causes:** report a shared root cause once under Cross-cutting issues and reference it from each affected feature.
- **Concrete next step:** state the target owner, seam, or consolidation direction for each finding without writing speculative implementation patches.

## 4. Report

Present the findings in four sections:

1. **Scope and Feature Inventory:** audited paths, skipped paths, and the complete list of features checked.
2. **Summary Table:** ranked by severity:
   `| # | Severity | Axis | Feature(s) | Issue | Evidence | Handoff |`
   (`Handoff` is `refactor`, `prune-redundant-logic`, or `instruction-audit`.)
3. **Feature-by-Feature Findings (and Cross-Cutting Issues):** grouped by feature with `file:line`, concrete scenario, structural count, and proposed direction. If a checked feature has no architectural issues, state `No architectural issues found` explicitly.
4. **Recommended Order:** group immediate safe cleanups (`prune-redundant-logic`) separately from structural refactors, ordered by dependency and risk, noting what behavior to pin with tests before refactoring.

## Related skills

- Diff-scoped review before commit or merge: use `code-review`.
- Behavior-preserving deletion of redundant checks, dead options, and duplicate helpers: hand off to `prune-redundant-logic`.
- Comment-only hygiene after cleanup: use `anti-slop-comments`.
- Stale or contradictory agent instructions and harness prompts: use `instruction-audit`.
