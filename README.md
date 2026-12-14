# pi-toolkit

Personal Pi distribution that bundles focused extensions, a bordered user-message style, agent skills, the Night Owl theme, global instructions, and the `pi-worktree` CLI.

## Install

Requires Pi **1.3.0 or later**. Install the complete toolkit:

```bash
pi install npm:@maxiaochao/pi-toolkit
```

That one install enables six child packages by default, because their source is embedded in the toolkit tarball: `pi-cache-export`, `pi-codex-edit`, `pi-herdr-subagents`, `pi-scheduler`, `pi-background-tasks`, and `pi-worktree`.

`pi-openai-account-pool` is optional and stays a separate install:

```bash
pi install npm:@maxiaochao/pi-openai-account-pool
```

Update it:

```bash
pi update npm:@maxiaochao/pi-toolkit
```

Restart Pi after updating. `pi update --extensions` has the same effect when updating all installed packages. Explicitly versioned sources remain pinned and must be changed or reinstalled without the old version suffix.

## Child packages

**Pi ACP:** Every AGY session launched by this package includes `--dangerously-skip-permissions`, including Herdr children and sessions started with `pi --no-approve`. Commands can modify files and connected devices without confirmation. Use only in trusted environments.
AGY `ask_question` calls use Pi dialogs, including ordered multiple questions and per-option multi-select confirmation, then continue within the same visible turn.

| Package | Capability | Installed by `pi-toolkit` | Install | Update | Why |
|---|---|---|---|---|---|
| [pi-acp](packages/acp/README.md) | Local Antigravity CLI over ACP with Pi tool cards and Herdr reports (Pi 1.10+) | No | `pi install npm:@maxiaochao/pi-acp` | `pi update npm:@maxiaochao/pi-acp` | Use Antigravity’s own tools and instructions without leaving Pi |
| [pi-claude-cage](packages/claude-cage/README.md) | Claude Code in a Linux Cage guest over one persistent stdio process per Pi runtime, with host tools and preemptible Pi cache warming | No | `pi install npm:@maxiaochao/pi-claude-cage` | `pi update npm:@maxiaochao/pi-claude-cage` | Reuse host build tools without a host Claude CLI |
| [pi-cache-export](packages/cache-export/README.md) | Tau-aligned interactive cache dashboard for Pi sessions | Yes | `pi install npm:@maxiaochao/pi-cache-export` | `pi update npm:@maxiaochao/pi-cache-export` | Because I watched the cache video on @alejandro.ao YouTube, which has a Tau style page for viewing cache |
| [pi-codex-edit](packages/codex-edit/README.md) | Codex-harness `apply_patch` routing for selected GPT models | Yes | `pi install npm:@maxiaochao/pi-codex-edit` | `pi update npm:@maxiaochao/pi-codex-edit` | The core lies in the fact that the Codex model is naturally good at apply_patch, and the model is trained on this during training. However, hash-based in-context patch schemes have high token costs and complexity |
| [pi-herdr-subagents](packages/herdr-subagents/README.md) | Visible Herdr Pi Agents coordinated by a small task state machine | Yes | `pi install npm:@maxiaochao/pi-herdr-subagents` | `pi update npm:@maxiaochao/pi-herdr-subagents` | I wanted simple serial or bounded-parallel dispatch while each task stays a real interactive Pi session in its own Herdr pane, and the main conversation only receives short summaries instead of every child's full transcript |
| [pi-openai-account-pool](packages/openai-account-pool/README.md) | Several ChatGPT Plus/Pro logins behind `openai-codex`, switching accounts on a proven quota limit | No | `pi install npm:@maxiaochao/pi-openai-account-pool` | `pi update npm:@maxiaochao/pi-openai-account-pool` | One `/login openai-codex` credential overwrites the previous one, so hitting the subscription limit meant logging in again by hand mid-task; this keeps the accounts I authorized side by side and continues the same request on the next usable one |
| [pi-background-tasks](packages/background-tasks/README.md) | Background shell jobs, bounded logs, completion notifications, hidden prompt-cache refreshes while idle and a compact shell counter | Yes | `pi install npm:@maxiaochao/pi-background-tasks` | `pi update npm:@maxiaochao/pi-background-tasks` | Long builds and delayed log checks should keep running while the main agent does other work; these are local processes, not subagents. Click the shell count or press Alt+J to inspect and stop tasks inside Pi |
| [pi-scheduler](packages/scheduler/README.md) | Session-scoped interval prompts with Agent and `/schedule` controls | Yes | `pi install npm:@maxiaochao/pi-scheduler` | `pi update npm:@maxiaochao/pi-scheduler` | I don't recommend this, it's just that it sends messages to the main session at loop intervals |
| [pi-worktree](packages/worktree/README.md) | Worktree CLI, current-session switching Extension, and agent skill | Yes | `pi install npm:@maxiaochao/pi-worktree` | `pi update npm:@maxiaochao/pi-worktree` | In addition to the basic worktree CLI + skill, what can be achieved is to directly switch to the worktree path in the main conversation to continue the task conversation after communicating the requirements in the main conversation |

Each child README owns its feature description, motivation or upstream alignment, examples, screenshots/demos, configuration, and test documentation.

Scheduler accepts `/schedule <prompt>` in Pi to repeat a prompt every 20 seconds. Use `/schedule add <interval> <prompt>` for another interval; management words remain reserved. See [Scheduler commands](packages/scheduler/README.md#user-command).

In Pi 1.4+ fullscreen mode, click a task row in the Herdr Subagents Fleet widget to focus that exact subagent pane. Keyboard navigation and `/herdr-subagents focus <task-number>` remain available.

Herdr Subagents normally waits for its batch. Set `background: true` for a read-only batch to return after durable acceptance while the parent continues independent work. The terminal summary resumes the parent automatically. One parent session owns at most one active Herdr batch; write-capable Personas remain foreground-only.

Background Tasks combines unread completions after any current tool batch, before the next model request, including when the main agent waits for a synchronous subagent. Idle completions wake the main agent automatically, except after a user interrupt: results remain available until the next user-message run. Running tasks never wake the parent; while it is idle, Toolkit Core keeps its prompt cache warm with hidden refreshes that add nothing to the conversation. Reading a finished task's `output` through the tool consumes its pending reminder. The tool is fixed to `model-only`, not callable through Codemode. A concise default tool-list entry and declaration distinguish finite commands expected to exceed 30 seconds or long one-shot waits from quick Bash commands; one tool-scoped prompt rule keeps waiting out of the foreground, and start returns a separate short completion-notification reminder. Completion sends only status and log paths with guidance to search or read bounded ranges progressively; it does not read or inject log bodies. Large metadata batches are retained for later boundaries under a defensive 16-KiB text cap. Explicit model and structured output bodies share the same 100-line/8-KiB tail. A compact `1 shell` / `N shells` counter on the bottom footer row, beside editor status when present, opens a local list/details panel with aligned Status, Runtime, Command and bounded live Output. Command previews fold script line breaks into spaces and wrap continuously; execution keeps the original script. The panel hides the entire footer until closed. Alt+J opens it without mouse support; there are no `/bg` commands or Herdr tabs/panes. See [controls and footer compatibility](packages/background-tasks/README.md#user-controls-and-status), [idle waits](packages/background-tasks/README.md#idle-waits), and [completion delivery](packages/background-tasks/README.md#completion-delivery).

Codex Edit personal routing rules belong in `~/.pi/agent/codex-edit.json`, not inside `node_modules`. User fields override bundled defaults; `models` replaces the complete default list. The file survives package updates and is shared by parent sessions and explicitly configured subagents using the same agent directory. Use `/reload` after editing it, and start new subagents. See [Codex Edit configuration](packages/codex-edit/README.md#configuration).

Child panes keep `Alt+P` and `/parent` navigation without a persistent shortcut footer hint. Editor status remains owned by the loaded editor extension.

Herdr Subagents accepts independently optional `tasks[].model` and `tasks[].thinking` overrides. Omit them unless the user requests a task-specific override; omitted fields keep the existing configuration and inheritance rules.

Herdr Subagents tasks require an explicit `agent` Persona; no default `worker` is selected. Choose `reviewer` for independent reviews of proposals, designs, documents, implementations, or analysis; `explorer` for codebase investigation; and `worker` for file-changing work. Control `list` returns names and descriptions for selection, plus configuration diagnostics when present; use `/herdr-subagents agents` and `settings` for detailed configuration. Personas select exact resources already installed and enabled in the parent Pi through JSON `packages`, `extensions`, and `skills` lists. Children receive absolute local paths and never fetch or independently resolve package sources. Whole-package selection preserves enabled Extensions, Skills, prompt templates, and themes. Model Provider packages must be selected explicitly. See [parent resource loadouts](packages/herdr-subagents/README.md#parent-resource-loadouts) for naming, precedence, trust, and isolation.

Multiple standalone children may be installed together. `pi-acp`, `pi-todo`, `pi-claude-cage` and `pi-openai-account-pool` may also be installed alongside the complete toolkit because none is embedded. Every other child in the table above, including `pi-background-tasks`, is embedded, so a second install exposes the same resource twice.

Use `--local` with install or remove when the package declaration belongs to a project's `.pi/settings.json` rather than personal settings.

Root and child versions remain independent, but repository release tooling publishes a modified child and a new toolkit snapshot from the same commit. Run `pi update --extensions` to update all installed packages. Explicit version sources such as `npm:@maxiaochao/pi-toolkit@0.9.3` remain pinned.

## Toolkit-only features

### User message box

The toolkit renders each user prompt inside a full-width bordered box with a `user` label, themed background, Markdown support, and width-aware wrapping. It changes presentation only. Session content and model context remain unchanged.

![Bordered user message](extensions/user-message-box/docs/screenshot.png)

The renderer is adapted from the MIT-licensed [`pi-ui-enhancement`](https://github.com/ahati/pi-ui-enhancement) user-message implementation. Attribution and the retained license are in `extensions/user-message-box/`.

### OpenAI 12-hour prompt cache

Set `PI_CACHE_RETENTION=long` before starting Pi to request OpenAI's 12-hour minimum prompt-cache lifetime:

```bash
export PI_CACHE_RETENTION=long
```

The toolkit upgrades existing OpenAI Responses payloads from `prompt_cache_options.ttl: "30m"` to `"12h"` for the GPT-6 model family. GPT-5.6 is intentionally excluded because the ChatGPT-authenticated Codex backend is not the public Responses API and does not provide equivalent evidence for this toolkit policy.

This extension sends no extra model request and adds nothing to the conversation. OpenAI charges 12-hour cache writes at 2.5 times the ordinary input rate instead of 1.25 times for 30-minute writes; cache-read pricing is unchanged. Pi 1.6 can still estimate those writes with its 30-minute catalog rate, so use provider billing as the cost authority. ChatGPT-authenticated `openai-codex` requests are unchanged because that endpoint rejects `prompt_cache_options`, including for `gpt-5.6-sol`. Unsupported providers, other request shapes, and sessions without `PI_CACHE_RETENTION=long` are also unchanged.

If you previously created a personal copy, remove `~/.pi/agent/extensions/openai-cache-12h` after updating the toolkit. Loading both copies is unnecessary, although the payload transformation is idempotent.

### `/btw`

`/btw` is disabled for Pi ACP and the legacy Antigravity ACP provider. Pi cannot enforce the side chat's read-only tools on an external agent. Switch models before opening BTW.

`/btw` opens a separate side-chat session that shares the main conversation context without entering it. The side session has read-only tools (`read`, `grep`, `find`, `ls`) and cannot modify files or run commands; its prompt lives in `extensions/btw/prompt.md`. Main and restored side history are seeded through SessionManager; subsequent questions reuse the side session. The side session keeps the main session's leading system message and history as its prefix and adds only its read-only tool changes, so providers that match caches by content, such as Claude, reuse the main cache. OpenAI-style providers route caches by session ID, so the first side question usually misses there. Closing it can optionally inject a summary, which the side session writes itself. Use `Up` / `Down` for line scrolling and `PageUp` / `PageDown` for page scrolling.

### Global instructions and theme

The postinstall hook:

- synchronizes `global/AGENTS.md` to `~/.pi/agent/AGENTS.md`;
- when Antigravity CLI (AGY) is configured (`~/.gemini/config` exists), adds that file to `~/.gemini/config/rules.json` `entries` so AGY loads the same global rules. Existing entries are kept, and a malformed file is reported and left unchanged;
- selects `nightowl` only when no theme is configured;
- installs the bundled worktree CLI and bash completion.

Existing theme choices are preserved. To sync only the global instructions from a checkout:

```bash
bash scripts/install.sh
```

## Bundled skills

| Skill | Purpose |
|---|---|
| [`anti-slop-comments`](skills/anti-slop-comments/SKILL.md) | Apply the upstream [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) rules when writing or cleaning code comments; Pi can select it automatically, or use `/skill:anti-slop-comments` explicitly |
| [`code-review`](skills/code-review/SKILL.md) | Review a diff along three independent axes: Correctness (bugs the change adds or exposes), Standards (documented rules it breaks), and Spec (whether it does what its issue or spec asked). Adapted from [`mattpocock/skills`](https://github.com/mattpocock/skills/tree/main/skills/engineering/code-review) with a Correctness axis added |
| [`instruction-audit`](skills/instruction-audit/SKILL.md) | Audit agent instructions and harness code for stale facts, contradictions, unsupported frontmatter, incomplete tool contracts, dated scaffolds, and rules that prose enforces when a test could; reads each project's rejected proposals from `docs/agents/instruction-audit.md` and counts skill loads from local Pi sessions. Checks adapted from Anthropic's `prompt-audit` and `harness-audit` guides |
| [`prune-redundant-logic`](skills/prune-redundant-logic/SKILL.md) | Remove checks an upstream already guarantees, impossible fallbacks, error handling that hides defects, unreachable branches, unused return values, dead options, and duplicated helpers while keeping real boundary checks; every deletion names its guarantor |
| `web-browser` | Launch and automate an isolated Chrome/Chromium session through CDP |
| `herdr` | Control Herdr workspaces, tabs, panes, and agents |
| `tapd` | Investigate and operate on TAPD items with workspace, evidence, and safe-download guardrails |

Package-specific skills, such as `pi-worktree`, are documented by their child package.

## Repository

This repository is an npm workspace. Child implementations live under `packages/*`; `extensions/` contains toolkit-only modules such as BTW and the OpenAI 12-hour cache policy. Development, testing, media generation, and release rules are documented in [AGENTS.md](AGENTS.md).

### Post-release verification

After pushing a release, run from this checkout:

```bash
npm run release:check -- v0.13.1
# Wait up to 15 minutes, polling every 15 seconds:
npm run release:check -- v0.13.1 --timeout 900 --interval 15
```

Omit the tag to use the current root `package.json` version. Requires Node.js, Git, npm, tar, authenticated GitHub CLI (`gh auth login`), and local release tags (`git fetch origin --tags` if needed).

The read-only check verifies remote tag commits, waits for the matching `publish.yml` run to succeed, and checks exact public npm versions and tarball integrity. It compares every packaged file and mode against an isolated snapshot of the release tag, including an optional coordinated child release. It uses the tag rather than uncommitted checkout changes, never installs or publishes, and removes temporary downloads. Failures exit nonzero; only a pending workflow or npm `E404` is retried within the shared timeout (600 seconds by default). Local packing uses `--ignore-scripts`, matching this repository's source-only packages; packages that add generated prepack output will need this check updated.

## Safety and evidence boundaries

Cache Export reports provider/Pi usage, not measured server cache state. Main requests and auxiliary calls are separate; missing reasoning or retention remains unknown. Relative paths use the session cwd. Herdr children get at most one missing-report reminder and report unconfirmed outcomes explicitly. Codex Edit preflights path hierarchy conflicts and preserves executable bits on moves. Account-pool transient refresh errors never justify rotation, and delivered output forbids replay. Worktree reuse always returns the worktree root and keeps the current Agent running when already active. Create siblings from the current worktree’s HEAD while preserving session history by fork. `info`/`remove` resolve actual registered paths, including external slash-named branches; removal protects main/current/locked worktrees even with the new `remove --force` option. Herdr history is a cursor-paged run index (10 by default, up to 50), with task summaries available through status. Browser profile reset requires Chrome to be stopped.
