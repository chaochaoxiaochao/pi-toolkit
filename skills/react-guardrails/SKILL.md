---
name: react-guardrails
description: Set up deterministic React + TypeScript guardrails (ESLint 9, strict TS, Knip) or ratchet a review mistake into a lint rule.
argument-hint: "[init | ratchet <mistake to ban>]"
disable-model-invocation: true
---

Turn codebase standards into deterministic compiler, linter, and architecture checks so broken patterns fail in a _tight_ `check` loop instead of relying on prose reminders.

## Choose the mode

- **`init`** (default when no specific mistake is named): audit or install the full React + TypeScript guardrail stack.
- **`ratchet <mistake>`**: encode a single recurring mistake into a permanent type, lint, or boundary rule.

## Mode 1: `init`

1. **Inspect the repo first.** Read `package.json`, `tsconfig.json`, existing linter/formatter configs, and the `src/` directory layout.
   - If the repo already uses **Biome**, stop and ask the user whether to keep Biome (limiting custom AST rules) or add ESLint 9 alongside it for lint-only guardrails.
   - If the repo has pre-existing source code or already uses **Oxlint**, read [`references/legacy-and-speed.md`](references/legacy-and-speed.md) before editing configs.
2. **Load the rule templates.** Read [`references/rules.md`](references/rules.md) for the exact `tsconfig.json`, ESLint 9 Flat Config (`eslint.config.mjs`), Knip, and `package.json` templates.
3. **Install and configure.**
   - Apply strict `tsconfig.json` flags (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`).
   - Install ESLint 9 (`eslint`), `typescript-eslint` v8, `eslint-plugin-react-hooks`, and `@eslint-community/eslint-plugin-eslint-comments` (plus `knip` when dead-code checking is wanted).
   - Configure `eslint.config.mjs` with:
     - `typescript-eslint` `strictTypeChecked` (including `no-floating-promises` and `no-misused-promises`).
     - Zero _escape hatches_: ban `any`, `as` type assertions (`as const` stays allowed), `@ts-*` suppression comments, and `eslint-disable` comments.
     - React Hooks and Compiler rules via `eslint-plugin-react-hooks`.
     - Product-code `useEffect` ban, exempting only a designated low-level directory (e.g. `src/lib/effects/**`).
     - Project-specific `no-restricted-syntax` and layer-boundary `no-restricted-imports` rules matched to the actual directory layout.
   - Add a single `check` script in `package.json` (`tsc --noEmit && eslint . --max-warnings=0`, appending `&& knip` if installed).
4. **Verify _red_ then green.**
   - Run the `check` script and confirm zero errors and zero warnings.
   - Temporarily verify that at least one banned pattern (e.g. `useEffect` or `as any` in product code) turns `check` _red_, then revert the temporary edit and re-run `check` until green.
   - Add one short line to the repo's `AGENTS.md` / `CLAUDE.md` (if present) requiring `npm run check` to pass without relaxing rules.

**Done when**: `tsconfig.json`, `eslint.config.mjs`, and `package.json` are wired, a banned snippet proved the guardrails go _red_, and the final `check` run exits 0 with zero warnings.

## Mode 2: `ratchet`

1. **Pick the tightest enforcement layer** (prefer earlier layers):
   1. Type system / discriminated union / API signature (makes invalid states unrepresentable).
   2. `no-restricted-imports` or directory boundary rule (blocks forbidden modules or cross-layer edges).
   3. `no-restricted-syntax` AST selector (blocks a specific syntax or JSX/API misuse).
   4. Existing plugin rule or custom local ESLint rule.
2. **Write the rule with a positive fix message.** Every rule `message` must name the preferred replacement (e.g. `"Use <Button> from @/components/ui/Button instead of raw <button>."`).
   - When adding to `no-restricted-syntax` in ESLint Flat Config, compose into the shared selector array—a second config block defining `no-restricted-syntax` overwrites the first instead of merging. See [`references/rules.md`](references/rules.md).
3. **Prove _red_ then green.**
   - Run ESLint against a minimal reproducing snippet of the banned mistake (e.g. via `npx eslint --stdin --stdin-filename src/example.tsx`) and confirm it fails with your exact rule message.
   - Confirm the positive replacement passes.
   - Run the repo's full `check` command and fix or scope any legitimate pre-existing hits with the user.

**Done when**: the new rule is _red_ on the mistake, green on the intended replacement, and the repo's `check` command exits 0.

## Invariants

- Enforce every guardrail at `"error"`, never `"warn"`, and run ESLint with `--max-warnings=0`.
- Fix code to satisfy guardrails; edit `tsconfig.json` or `eslint.config.mjs` to relax a rule only when the user explicitly requests that relaxation.
- Report exact verification commands and their pass/fail results.
