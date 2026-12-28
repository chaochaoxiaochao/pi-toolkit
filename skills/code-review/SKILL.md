---
name: code-review
description: "Review a diff along three axes: Correctness (bugs the change adds or exposes), Standards (documented rules the change breaks), and Spec (whether the change does what its issue or spec asked). Use when the user wants to review a branch, a PR, work-in-progress changes, or asks to \"review since X\"."
disable-model-invocation: true
license: LICENSE
---

# code-review

Review one diff along three independent axes, then report them side by side:

- **Correctness**: does the change add or expose a bug?
- **Standards**: does the change break a documented rule of this repository?
- **Spec**: does the change do what its originating issue or spec asked?

A change can pass one axis and fail another. Correct code can implement the wrong thing, and code that matches its spec can still crash. Keep the axes separate so one cannot mask another.

This skill reports findings and edits nothing.

## 1. Pin the scope

- If the user names a commit, branch, tag, or PR, review `git diff <fixed-point>...HEAD`.
- Otherwise review the current branch against the default integration branch: `git diff $(git merge-base HEAD <base>)`, where `<base>` is `origin/HEAD`, else `main` or `master`. Never use the branch's own tracking upstream as the base.
- Include staged, unstaged, and untracked files. Reviews often run before the commit.
- Record the commit list with `git log <base>..HEAD --oneline`.
- On the default branch with a clean tree, ask which range to review.
- Confirm the diff is not empty before starting any axis.

## 2. Collect the sources

**Spec sources**, in this order:

1. Issue references in commit messages (`#123`, `Closes #45`). Fetch them through the repository's issue workflow; if `docs/agents/issue-tracker.md` exists, follow it.
2. A path or link the user passed.
3. A spec under `docs/`, `specs/`, or `.scratch/` that matches the branch or feature.
4. Otherwise ask. If there is no spec, skip the Spec axis and say so in the report.

**Standards sources:** `AGENTS.md` or `CLAUDE.md` in the repository root and in every ancestor directory of a changed file, plus `CODING_STANDARDS.md`, `CONTRIBUTING.md`, and any other file that documents how code should be written. A directory's file governs only the files at or below it. Skip rules that tooling already enforces.

## 3. Run the axes

Delegate each applicable axis to its own independent read-only reviewer, all in parallel. Run the axes yourself, in sequence and with separate findings, only when one of these applies:

- No subagent tool is available, or this session is itself a subagent.
- The user asked for a quick review or no subagents.
- The change touches one file and at most 30 changed lines.

Give each reviewer the diff command, the commit list, its sources from step 2, its brief below, and the finding rules in step 4. If a reviewer cannot run commands, write the diff and commit list to a file outside the repository and pass its path. Do not give it your own conclusions.

Before reporting, check each returned finding against the code. Drop a finding only when the code disproves it, and say so in the report.

### Correctness brief

Find bugs the change adds, worsens, or re-exposes. Use these angles, and do not let one angle suppress another:

1. **Line scan.** Read every hunk, then the whole enclosing function. For each line, ask what input, state, timing, or platform makes it wrong: inverted conditions, off-by-one, null or undefined access, missing `await`, falsy-zero checks, copy-paste with the wrong variable, swallowed errors.
2. **Removed behavior.** For each deleted or replaced line, name the invariant it enforced, then find where the new code re-establishes it. If nothing does, that is a candidate: a dropped guard, error path, validation, or test.
3. **Callers and callees.** For each changed function or interface, find its callers. Check for new preconditions, a changed return shape, new exceptions, and ordering dependencies. Check whether another change in the same diff makes a call unsafe.
4. **Sweep.** After the first pass, re-read the diff looking only for gaps: moved code that lost a guard, a flipped config default, setup and teardown that no longer match, and lock scopes that shrank. Also check whether the change adds efficiency regressions: redundant computation or repeated I/O, independent operations run sequentially, blocking work on startup or a hot path, or long-lived closures capturing large enclosing scopes.

### Standards brief

Report each place the diff breaks a documented rule. Quote the rule, name its source file, and quote the line that breaks it. Report no style preference and no "spirit of the doc" inference.

Then check the smell baseline below. A smell is always a judgment call, never a hard violation, and a documented repository rule overrides it. Report a smell only when it makes this change harder to change or understand:

- **Mysterious name**: a name that does not reveal what it does or holds.
- **Duplicated code**: the same logic shape in more than one place in the change, or new code that re-implements an existing helper. Point to `prune-redundant-logic` for the fix.
- **Feature envy**: a function that uses another object's data more than its own.
- **Data clumps**: the same fields or parameters that always travel together.
- **Primitive obsession**: a primitive standing in for a domain concept.
- **Repeated switches**: the same branch cascade on the same type in several places.
- **Shotgun surgery**: one logical change that forces scattered edits.
- **Divergent change**: one module edited for several unrelated reasons.
- **Speculative generality**: parameters, hooks, or abstractions for needs the spec does not have.
- **Message chains**: long navigation chains that callers should not depend on.
- **Middle man**: a function or class that only delegates.
- **Refused bequest**: an implementer that ignores most of what it inherits.
- **Shallow patch (wrong altitude)**: layering a fragile special case on shared infrastructure to patch a symptom instead of fixing the underlying mechanism.

### Spec brief

Quote the spec line for each finding and report:

1. Requirements that are missing or partial.
2. Behavior the spec did not ask for (scope creep).
3. Requirements that look implemented but behave wrongly.

## 4. Finding rules

These apply to every axis:

- Each finding states the location (`file_path:line_number`), a concrete failure scenario or the broken rule, the evidence, and the fix.
- Rank with the `reviewer` severity scale: `blocker`, `high`, `medium`, `low`. Mark a finding `pre-existing` when the change did not introduce or worsen it. A change that re-exposes an old bug is not pre-existing.
- Report a repeated mistake once and list its other places.
- Report no finding without a scenario or a quoted rule. It is valid for an axis to report nothing.

## 5. Report

Present the axes under `## Correctness`, `## Standards`, and `## Spec`. Do not merge or re-rank findings across axes.

State whether subagents reviewed the axes; if not, name the exception from step 3 that applied. End with one line per axis: the finding count and the most severe finding. Do not pick one winner across axes.

## Related skills

This skill reports and does not clean up. Hand cleanup findings to these skills, which the user or the main session runs:

- Redundant checks, impossible fallbacks, dead options, and duplicated code, including new code that re-implements an existing helper: report them under Standards as judgment calls and point to `prune-redundant-logic`. Do not report the same duplication twice as a separate smell.
- Comments that only restate code or read as generic AI filler: point to `anti-slop-comments`. They are standards violations only when a documented rule says so.
- Pre-existing, cross-module coupling, SSOT splits, or repository-wide maintainability debt surfaced during a diff review: mark them `pre-existing` here and point systemic feature-by-feature auditing to `architecture-audit`.
