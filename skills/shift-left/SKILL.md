---
name: shift-left
description: Fix a caught mistake and move the check as early in the workflow as possible—type, lint, contract test, or spec—then prove it goes red without the fix.
argument-hint: "[mistake or bug to fix and guard against]"
disable-model-invocation: true
---

# shift-left

Fix the caught error and harden the process that let it slip through. Move enforcement as far left as practical—into a _tight_ check that catches the whole _class_ of bug before human review—and delete prose rules once an automated check replaces them.

## Procedure

1. **Identify the failure _class_ and missed gate.**
   Name the concrete bug, the repeatable _class_ of mistake it represents, and why existing compiler, linter, or test checks let it pass. If the bug is already fixed in the conversation or working tree, treat that fix as the target; otherwise fix it as part of step 4.

2. **Choose the leftmost _tight_ layer.**
   Pick the earliest layer that catches the whole _class_ at low maintenance cost:
   1. **Design / formal spec** — TLA+, state-machine model, or property-based spec for concurrency, protocol races, or distributed invariants before writing code.
   2. **Type system / API signature** — required parameters, discriminated unions, branded types, or narrowed return types so invalid code fails compilation.
   3. **Linter / static analysis** — compiler warning promoted to error, import boundary, AST selector, or custom lint rule when types cannot express the constraint.
   4. **Contract / invariant test** — a fast test in the main suite scanning all registered entries (routes, manifests, handlers, schemas) or guarding the regression boundary.
   5. **Instruction prose (`AGENTS.md` / `CLAUDE.md`)** — only for project context or subjective judgment that automated checks cannot decide.

   When the best option alters a public API, adds a dependency/tool, or involves a trade-off between two layers, present the top 1–2 options with trade-offs and wait for the user's choice before implementing. If the mistake is a genuine one-off with no repeatable _class_, state that plainly and fix the bug without inventing a brittle check.

3. **Implement the check for future agents.**
   - Guard the whole _class_ (for example, every registered route or manifest entry) rather than hardcoding only the single failing instance.
   - Use types, AST rules, or runtime contracts so formatting changes cannot break or bypass the check.
   - Write failure messages that name the violation and the positive fix (for example: `Route POST /orders has no auth policy; pass auth: requireRole(...) or auth: "public".`).
   - Wire the check into the repository's standard verification command (`npm test`, `npm run check`, `scripts/check.sh`, or CI) so future sessions hit it automatically.

4. **Prove _red_, then prove green.**
   A check is only a check when you have seen it fail:
   - Run the new check **without** the bug fix (before applying the fix, with the fix temporarily reverted, or against a minimal unfixed reproducer) and confirm it fails _red_ with the exact expected message.
   - Apply or restore the fix, confirm the new check turns green, and run the repository's full verification command.

5. **Prune superseded prose.**
   Search `AGENTS.md`, `CLAUDE.md`, and nearby developer docs for rules now enforced by the new check. Delete or shorten lines the check replaces; keep prose only for rationale or context the check cannot express.

**Done when**: the bug is fixed, the new check was observed _red_ without the fix and green with it, the check runs through the repository's standard verification entrypoint, superseded instruction prose is pruned, and the report names the failure _class_, chosen layer, exact red/green commands and results, and any prose removed.
