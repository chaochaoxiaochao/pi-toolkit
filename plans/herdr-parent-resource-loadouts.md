# Herdr Subagents Parent Resource Loadouts

## Context

Herdr Subagents currently launches each child with `--no-extensions --no-skills`, then passes Persona-configured Pi source strings and bare skill values directly to the child. This breaks the intended "trimmed parent Agent" model:

- `npm:` Extension sources are resolved independently and can run a different version from the parent.
- Bare Skill names are interpreted as filesystem paths and silently fail to load.
- A plain `--tools` allowlist removes tools registered by selected Extensions, which led to the hard-coded `edit -> apply_patch` exception.
- Invalid higher-precedence resource configuration can silently fall back to a lower layer and run a different loadout.
- Child startup errors such as a missing model Provider are currently masked as a generic Herdr startup timeout.

The intended outcome is a child loadout selected from resources already installed and enabled for the parent environment. The child must never fetch or install a Package. A Persona can choose a whole Pi Package when its Extensions, Skills, Prompts, and Themes form one capability, or choose individual Extensions and Skills when only part of a Package is needed.

## Approach

### Public configuration

Keep portable behavior in Persona Markdown:

- `name`
- `description`
- `access`
- Pi built-in `tools`
- role system prompt

Move host resource bindings to `herdr-subagents.json`:

```jsonc
{
  "personas": {
    "worker": {
      "model": "claude-cage/claude-opus-5-5",
      "thinking": "high",
      "packages": [
        "pi-web-access",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-codex-edit"
      ],
      "extensions": ["rtk"],
      "skills": ["web-browser"]
    }
  }
}
```

Resource meanings:

- `packages`: select a whole parent-installed Pi Package and preserve its native manifest resources. Package identity comes from the nearest effective `package.json`, so an embedded Toolkit child such as `packages/codex-edit` resolves as `@maxiaochao/pi-codex-edit` rather than `@maxiaochao/pi-toolkit:codex-edit`.
- `extensions`: select one Extension runtime unit by a stable name from the parent resource catalog. Selecting an Extension trusts all of its tools, commands, hooks, prompt changes, and runtime-discovered resources.
- `skills`: select one effective Skill by name from the parent Skill registry.

Each Persona must explicitly select the Package that supplies its configured model Provider. For example, `model: "claude-cage/claude-opus-5-5"` requires `packages: ["@maxiaochao/pi-claude-cage"]`. Do not infer Provider ownership through a match table.

Stable selector naming:

- Package selectors are the nearest owning `package.json` `name`. Embedded standalone packages retain their own names.
- A Package-owned individual Extension uses `<package-name>:<extension-id>`. Derive `extension-id` from the manifest-declared path: file stem, parent directory when the stem is `index`, or directory name for a directory entry.
- A standalone global/project Extension uses a unique bare ID derived by the same file/directory rule, such as `rtk`.
- A Skill selector is its effective Skill frontmatter `name` after Pi collision precedence.
- Ambiguous short IDs fail and list canonical candidates. Do not guess by scope or path precedence.

The configuration never accepts `npm:`, `git:`, URLs, refs, versions, relative paths, home-relative paths, or absolute paths. Unknown, disabled, missing, or ambiguous names fail before a Herdr pane is created.

This is an intentionally breaking replacement. Remove the old `defaultExtensions` setting and the old source/path semantics for Persona `extensions`. Remove `skills` and `extensions` from Persona Markdown. Do not retain a compatibility parser or deprecation fallback; old values fail with a concise migration error.

Resource-field precedence is evaluated independently for `packages`, `extensions`, and `skills`:

1. project `personas.<name>.<field>`
2. global `personas.<name>.<field>`
3. empty list

An explicit `[]` clears the lower layer. An invalid higher-precedence resource field makes that Persona unavailable; it never falls back to the global value. There are no top-level default or shared Package, Extension, or Skill lists in this phase.

### Parent resource catalog

Add one resolver Module that uses Pi's package/settings/resource machinery to produce a catalog of the resources currently installed and enabled for the parent environment:

- Package identity, version, root, source, and enabled Extension paths.
- Standalone global/project Extension IDs and paths.
- Effective Skill names and `SKILL.md` paths after Pi collision precedence.

Resolve selections once when a run starts. Pass only absolute local paths to the child and record the selected identities, versions, and paths in `task.json` for diagnostics and history. Resolution uses skip-missing/no-install behavior and must not mutate the Package cache.

Construct `DefaultPackageManager` with the parent `cwd`, `getAgentDir()`, and `SettingsManager.create(...)`, then call `resolve(async () => "skip")`. Treat `installFailures` as catalog diagnostics and fail when a selected Package or Extension is affected. Reuse each `ResolvedResource.metadata` entry (`source`, `scope`, `origin`, and `packageRoot`) instead of reparsing Pi settings.

Build the static Skill catalog from the resolved Skill paths with Pi's `loadSkills(...)` collision rules. Merge live `skill:<name>` command metadata from `pi.getCommands()` when available so a stable path contributed through `resources_discover` can be selected. A runtime-contributed Skill with no stable exposed path remains part of its owning Extension and cannot be selected independently.

For Toolkit-embedded standalone subpackages, assign ownership from the nearest nested `package.json`. This keeps the public identity stable between full Toolkit installation and standalone Package installation.

Use the parent's project-trust decision when creating `SettingsManager`. Persist that decision in the run/task loadout. Launch the child with `--approve` only when the parent trusted project resources; otherwise use `--no-approve`. The child must not load project resources that the parent declined.

### Child startup

The child remains isolated from broad discovery:

- `--no-extensions`
- `--no-skills`
- `--no-prompt-templates`
- `--no-themes`
- no MCP in the first implementation
- explicit absolute paths for the effective resources expanded from selected Packages, individual Extensions, selected Skills, and the mandatory report Extension

A selected whole Package expands to every resource of that Package that is enabled in the parent's resolved catalog: Extensions, Skills, Prompt templates, and Themes. Pass those resources individually with `--extension`, `--skill`, `--prompt-template`, and `--theme`; do not pass the Package root itself, because that could bypass the parent's per-resource filters and re-enable disabled manifest entries. A selected individual Extension is passed by absolute Extension path so static Package Skills/Prompts/Themes are not included. Selected Skills are passed by absolute `SKILL.md` path.

A task-level model override does not change the Persona resource selection. The caller must select a Persona whose configured Packages provide that model Provider. If the override is unavailable in the resolved child loadout, startup fails with the original `Model not found`/Provider diagnostic; Herdr does not add a Package automatically.

Built-in tools and Extension tools use separate control planes:

- Persona `tools` contains only supported Pi built-in tools.
- Start from `--no-builtin-tools`.
- Add selected built-ins with additive `--tools +...` entries.
- Exclude the complement with `--exclude-tools` so an Extension cannot reactivate an unselected built-in.
- Allow selected Extensions to register and dynamically activate their own tools normally.
- Always load and activate `subagent_report`.
- Load Codemode only when the Persona selects it.
- Remove the hard-coded `apply_patch` exception.

### Prompt policy

Centralize shared Child constraints and report protocol in the mandatory child runtime Extension. Persona prompts retain only role-specific behavior. Do not duplicate generic `You are a ... Subagent` identity lines across Persona files.

### Failure policy

Fail before pane creation when:

- A selected Package, Extension, or Skill does not exist in the parent catalog.
- A selector is ambiguous.
- A selected resource is disabled in the parent.
- A Package selector has no enabled Pi resources.
- A legacy source/path value is used.
- A higher-precedence Persona resource field is invalid.

On child startup failure, preserve and surface the real Pi/Provider error instead of reporting only a readiness timeout.

## Files to modify

Critical Herdr Subagents files:

- `packages/herdr-subagents/src/config.ts`
- `packages/herdr-subagents/src/personas.ts`
- `packages/herdr-subagents/src/live-agent.ts`
- `packages/herdr-subagents/src/tool.ts`
- `packages/herdr-subagents/src/batch-runner.ts`
- `packages/herdr-subagents/src/records.ts`
- `packages/herdr-subagents/extensions/subagent-report.ts`
- `packages/herdr-subagents/README.md`
- `packages/herdr-subagents/ARCHITECTURE.md`
- `packages/herdr-subagents/TESTING.md`
- `packages/herdr-subagents/CHANGELOG.md`

Likely new focused Module:

- `packages/herdr-subagents/src/parent-resources.ts`

Tests and fixtures:

- `packages/herdr-subagents/tests/config-resolution.mjs`
- `packages/herdr-subagents/tests/config.mjs`
- `packages/herdr-subagents/tests/extension-sources-load.mjs`
- `packages/herdr-subagents/tests/real-herdr-config.test.mjs`
- `packages/herdr-subagents/tests/real-herdr-smoke.mjs`
- relevant package/load fixtures under `packages/herdr-subagents/tests/fixtures/`

User-facing integration files to inspect during implementation:

- root `README.md`
- root `CHANGELOG.md`
- root `AGENTS.md`
- `docs/verification.md`

## Reuse

- Persona precedence and diagnostics: `packages/herdr-subagents/src/config.ts`.
- Persona Markdown discovery: `packages/herdr-subagents/src/personas.ts`.
- Child argv construction: `packages/herdr-subagents/src/live-agent.ts`.
- Durable task metadata: `packages/herdr-subagents/src/records.ts` and `packages/herdr-subagents/src/batch-runner.ts`.
- Existing real Pi Package loading fixture: `packages/herdr-subagents/tests/extension-sources-load.mjs`.
- Pi package/settings resolution exports: `DefaultPackageManager`, `SettingsManager`, and the Resource Loader APIs from `@earendil-works/pi-coding-agent`.
- Pi native tool selection: `--no-builtin-tools`, additive `--tools`, and `--exclude-tools`.
- Parent Skill command metadata where available: `pi.getCommands()` `skill:<name>` entries and `sourceInfo.path`.
- Existing Package identities from nested `packages/*/package.json` files.

## Steps

- [ ] Define the resolved Package, Extension, Skill, and selected-loadout data types and their stable naming rules.
- [ ] Implement parent resource discovery with no-install resolution and nested Package ownership.
- [ ] Expand whole-Package selections into the parent's enabled Extension, Skill, Prompt, and Theme paths instead of passing Package roots.
- [ ] Carry the parent's project-trust decision into catalog resolution and child CLI flags.
- [ ] Replace source/path resource configuration with name-based `packages`, `extensions`, and `skills` selection.
- [ ] Delete the old `defaultExtensions` field and remove Persona Markdown `skills`/`extensions` parsing without a compatibility path.
- [ ] Require each Persona to select the Package that supplies its configured model Provider; do not auto-infer Provider ownership.
- [ ] Make invalid higher-precedence resource configuration disable the Persona instead of falling back.
- [ ] Resolve and validate the complete child loadout before creating durable run records or Herdr panes.
- [ ] Persist resolved resource identities, versions, and absolute paths in task records.
- [ ] Rework Child argv construction to load selected absolute resources and separate built-in tool selection from Extension tool activation.
- [ ] Remove unconditional Codemode loading and the `apply_patch` special case.
- [ ] Resolve Skill names to exact parent paths and fail on missing or ambiguous names.
- [ ] Improve startup-error propagation so missing Providers and failed Extensions report their original cause.
- [ ] Centralize shared Child prompt/report policy and keep Persona prompts role-specific.
- [ ] Migrate global/project configuration and document the breaking configuration change.
- [ ] Update deterministic, load, package, and real-Herdr tests.
- [ ] Run full subpackage and root release acceptance required by `AGENTS.md`.

## Verification

### Deterministic configuration and catalog tests

- Resolve a whole single-Extension Package.
- Resolve an embedded Toolkit subpackage by its nested Package name.
- Resolve a standalone global Extension such as `rtk`.
- Resolve an individual Skill by effective parent name.
- Reject missing, disabled, ambiguous, and legacy source/path selectors.
- Reject invalid project Persona resource fields without falling back globally.
- Verify full Toolkit and standalone installation layouts resolve to the same logical subpackage identity.

### Real Pi child-loadout tests

- A fixture whole Package contributes every parent-enabled Extension, Skill, Prompt, and Theme while preserving parent resource filters.
- Selecting only its Extension excludes static Package Skills/Prompts/Themes.
- Selecting only its Skill excludes Package Extensions.
- Extension default-active and dynamically activated tools remain available.
- Unselected built-in tools remain excluded even if an Extension calls `setActiveTools()` for them.
- Codex Edit selects `apply_patch` through its own runtime behavior, without Herdr hard-coding it.
- `pi-web-access` can expose `web_enable` and dynamically add its configured tools.
- Child startup performs no npm/git fetch and does not create a new temp Package installation.

### Real Herdr acceptance

- Reviewer, explorer, and worker launch with their intended Package/Extension/Skill sets.
- A task-level model override never auto-adds a Provider Package and surfaces the original missing-Provider diagnostic.
- A real startup failure exposes the Pi/Provider diagnostic rather than only a timeout.
- Parent and Child use the same on-disk Package version and selected absolute resource path.
- Skills appear in the Child system prompt only when selected.
- Existing foreground lifecycle, report arbitration, Fleet behavior, cancellation, and cleanup remain unchanged.

### Required commands

- `npm --prefix packages/herdr-subagents test`
- `npm --prefix packages/herdr-subagents run load-test`
- `npm --prefix packages/herdr-subagents run test:real-herdr`
- `npm pack ./packages/herdr-subagents --dry-run`
- `npm test`
- `npm run load-test`
- `npm pack --dry-run`
- Update `docs/verification.md` with real-Pi and real-Herdr evidence.
