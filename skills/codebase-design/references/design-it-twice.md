# Design It Twice

Explore alternative interfaces for a new module or deepening candidate before committing to one shape. Based on Ousterhout's "Design It Twice": your first interface idea is rarely the best.

Uses the vocabulary in [`SKILL.md`](../SKILL.md) (**module**, **interface**, **seam**, **adapter**, **leverage**) and [`deepening.md`](deepening.md).

## 1. Frame the problem space

Before spawning sub-agents, write a short user-facing problem framing:

- Constraints any valid interface must satisfy.
- Dependencies and their category from [`deepening.md`](deepening.md).
- A rough illustrative code sketch that grounds the constraints (not a proposal).

Share this framing, then immediately proceed to Step 2.

## 2. Produce contrasting designs in parallel

Spawn 3–4 independent read-only sub-agents in parallel with fresh contexts (in **Pi**, use `herdr-subagents`; in **AGY**, use parallel `invoke_subagent` or `run_workflow`; if sub-agents are unavailable, draft each constrained design separately in the main session before comparing).

Give each sub-agent a self-contained technical brief (file paths, coupling details, dependency category, what sits behind the seam, the vocabulary from [`SKILL.md`](../SKILL.md), and the repository's `GLOSSARY.md` if present) plus one distinct design constraint:

- **Agent 1 (Minimal surface):** aim for 1–3 entry points max; maximise leverage per entry point.
- **Agent 2 (Flexible / extensible):** support varied callers and extension points cleanly.
- **Agent 3 (Common-case ergonomic):** make the dominant caller path trivial with smart defaults.
- **Agent 4 (Ports & Adapters, when cross-seam dependencies exist):** centre the interface on explicit ports and adapters.

Each sub-agent outputs:
1. Interface (types, entry points, parameters, invariants, ordering, error modes).
2. Caller usage example.
3. Complexity hidden behind the seam.
4. Dependency strategy and adapters.
5. Trade-offs: where leverage is high and where it is thin.

**Done when:** at least 3 genuinely distinct interface designs are ready with concrete caller examples and trade-offs.

## 3. Present, compare, and recommend

Present each design sequentially so the user can evaluate it on its own, then compare them across **depth** (leverage at the interface), **locality** (where future changes concentrate), and **seam placement**.

End with a single opinionated recommendation — picking the strongest design or a concrete hybrid — and state why.
