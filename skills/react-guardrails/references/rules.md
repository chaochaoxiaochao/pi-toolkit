# React + TypeScript Guardrail Templates (ESLint 9)

Baseline configuration for `init` and reference patterns for `ratchet`. Adapt paths (`src/lib/effects`, `src/components/ui`, `@/features/*`) to the repository's real layout.

## 1. Dependencies

```bash
npm i -D eslint @eslint/js typescript-eslint eslint-plugin-react-hooks @eslint-community/eslint-plugin-eslint-comments
# Optional cross-file dead-code & unused-export check:
npm i -D knip
```

## 2. `tsconfig.json`

Merge these flags into `compilerOptions`:

```json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true
  }
}
```

## 3. `eslint.config.mjs` (ESLint 9 Flat Config)

> **Flat Config gotcha**: If two matching blocks both set `no-restricted-syntax` (or `no-restricted-imports`), the later block replaces the earlier array instead of merging. Keep shared selectors in a base constant and spread them when extending.

```js
// @ts-check
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";

const baseRestrictedSyntax = [
  {
    selector:
      "CallExpression[callee.property.name='stubGlobal'][arguments.0.value='fetch']",
    message: "Do not stub global fetch. Mock HTTP requests through MSW instead.",
  },
];

const noRawButtonSelector = {
  selector: "JSXOpeningElement[name.name='button']",
  message: "Use <Button> from @/components/ui/Button instead of raw <button>.",
};

const noReactMemberUseEffectSelector = {
  selector: "MemberExpression[object.name='React'][property.name='useEffect']",
  message:
    "Avoid useEffect in product code. Use event handlers, derived state, or encapsulate inside src/lib/effects.",
};

const noUseEffectImportPath = {
  name: "react",
  importNames: ["useEffect"],
  message:
    "Avoid useEffect in product code. Derive state during render, handle actions in event handlers, or encapsulate inside src/lib/effects.",
};

export default defineConfig(
  {
    ignores: ["dist/**", "build/**", "coverage/**", "eslint.config.*"],
  },

  js.configs.recommended,

  // Strict type-aware TypeScript rules (scoped to TS files to keep projectService clean)
  {
    files: ["**/*.{ts,tsx}"],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      "@eslint-community/eslint-comments": eslintComments,
    },
    rules: {
      // TypeScript escape hatches
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" }, // `as const` remains allowed
      ],
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-expect-error": true,
        },
      ],

      // Explicit async safety (included in strictTypeChecked; locked here as non-negotiable)
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",

      // Block eslint-disable escape hatches
      "@eslint-community/eslint-comments/no-use": "error",

      // Base syntax bans
      "no-restricted-syntax": ["error", ...baseRestrictedSyntax],

      // Optional: curb oversized AI-generated components (enable if desired)
      // "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
    },
  },

  // React Hooks & React Compiler purity rules
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
    // Or `reactHooks.configs.flat["recommended-latest"]` when using React Compiler rules
  },

  // Product code: ban useEffect outside low-level effect wrappers
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/effects/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [noUseEffectImportPath],
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...baseRestrictedSyntax,
        noReactMemberUseEffectSelector,
      ],
    },
  },

  // UI primitive discipline (exempt the design-system folder itself)
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/ui/**", "src/lib/effects/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictedSyntax,
        noReactMemberUseEffectSelector,
        noRawButtonSelector,
      ],
    },
  },

  // Example architecture boundary: keep base UI free of feature/API imports
  {
    files: ["src/components/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [noUseEffectImportPath],
          patterns: [
            {
              group: ["@/features/*", "@/api/*", "**/features/**", "**/api/**"],
              message:
                "Base UI components must stay domain-free. Pass data and callbacks via props instead of importing features or api.",
            },
          ],
        },
      ],
    },
  },
);
```

## 4. `package.json` Check Loop

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "lint": "eslint . --max-warnings=0",
    "check": "npm run typecheck && npm run lint"
  }
}
```

When `knip` is installed, add `"deadcode": "knip"` and append `&& npm run deadcode` to `"check"`.

## 5. Architecture Boundaries for Larger Repos

When directory rules outgrow `no-restricted-imports` patterns (for example, strict feature isolation where `features/a` cannot import `features/b`), add `eslint-plugin-boundaries` or `dependency-cruiser` to declare an explicit layer matrix.
