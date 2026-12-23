# Legacy Codebases and Oxlint Speedup

Read this reference when:
1. Applying guardrails to an existing codebase with pre-existing lint/type errors.
2. `npm run check` is slow (>5s) or the repo already uses `oxlint`.

## Gradual Adoption in Legacy Codebases

Do not relax rules globally to silence old files. Scope strictness by directory so new code stays clean while legacy code shrinks over time:

1. **Scope strict blocks to new directories first** (e.g. `files: ["src/features/v2/**/*.{ts,tsx}"]`).
2. **Quarantine legacy directories explicitly** via `ignores: ["src/legacy/**"]` on the strict blocks, and record a short TODO noting which directories are quarantined.
3. **Require zero new errors on touched files**: run `eslint --max-warnings=0` on changed files in CI or pre-commit (`git diff --name-only --diff-filter=ACMR`) while migrating old folders one at a time.
4. **Never weaken `tsconfig.json` for a new feature**: if legacy code fails `noUncheckedIndexedAccess`, enable strict flags in a dedicated `tsconfig.strict.json` targeting new folders until migration completes.

## Oxlint Hybrid Speedup (Optional)

Keep **ESLint 9** as the home for custom `no-restricted-syntax` AST selectors and custom architectural boundaries. Add **Oxlint** only when ESLint latency slows down the agent loop (typically >5s per run) or when the repo already has `oxlint`:

```bash
npm i -D oxlint eslint-plugin-oxlint
```

1. Run `oxlint` first in `npm run check` so syntax, React, and Hooks errors fail in milliseconds:
   ```json
   {
     "scripts": {
       "lint:fast": "oxlint --deny-warnings",
       "lint:eslint": "eslint . --max-warnings=0",
       "check": "npm run lint:fast && npm run typecheck && npm run lint:eslint"
     }
   }
   ```
2. Place `...oxlint.configs["flat/recommended"]` (from `eslint-plugin-oxlint`) at the **end** of `eslint.config.mjs` to disable rules Oxlint already enforces, letting ESLint focus only on type-aware rules and custom AST/boundary restrictions.
3. For very large repos where `typescript-eslint` is the bottleneck, evaluate `oxlint --type-aware` as a replacement for type-aware ESLint rules while keeping ESLint solely for custom `no-restricted-syntax` and boundary plugins.
