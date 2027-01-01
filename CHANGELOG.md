## 2027-01-01 - v0.23.6

- pi-bot v0.3.1, openai-account-pool v0.1.13, claude-cage v0.4.6, background-tasks v0.9.1, herdr-subagents v0.14.13, codex-edit v0.2.5, cache-export v0.1.6, scheduler v0.2.3, worktree v0.5.6: Release what changed since each package's last version; see the entries below

## 2027-01-01 - v0.23.5

- pi-bot v0.3.0, acp v0.2.1: Pi Bot rebuilt: one agent per task, phone protocol 3, models and context settings on the phone; AGY does read-only tasks

## 2026-12-31 - v0.23.4

- pi-bot v0.2.0, acp v0.2.0, goal v0.1.17: Pi Bot 0.2 on pi-durable with persona files, swipe-to-delete and openai-cache-12h, ACP startup model fix and supervisor mode, Goal live log widget and background-job check deferral

## 2026-12-31 - v0.23.3

- goal v0.1.16, herdr-subagents v0.14.12: expand personal-setup examples with sanitized ~/.pi reference configs

## 2026-12-31 - v0.23.2

- pi-bot v0.1.0: add Pi Bot, one bot that dispatches work to visible Pi partners and asks only when you must decide
- Add the standalone `@maxiaochao/pi-bot` package: one bot that dispatches, checks and asks across all projects. It is not bundled.

## 2026-12-28 - v0.23.1

- worktree v0.5.5: Make review/cleanup skills manual, narrow pi-worktree trigger, and audit over-broad triggers

## 2026-12-28 - v0.23.0

- Add shift-left, codebase-design, prune-tests, and tool-latency-audit skills, fold slop checks into prune-redundant-logic, and group skills by role

## 2026-12-28 - v0.22.0

- background-tasks v0.9.0: Allow remapping or disabling shortcuts in background-tasks.json (#40)

## 2026-12-28 - v0.21.1

- acp v0.1.9: Keep ACP tools alive across text updates, pause watchdog during ask_question, show running tasks in Pi TUI, and drop the 60m tool cap interactively

## 2026-12-28 - v0.21.0

- background-tasks v0.8.0: Configure longer background runs without changing the 30-minute default timeout

## 2026-12-24 - v0.20.1

- background-tasks v0.7.1: mark bash sequential to prevent write/edit + bash same-turn races

## 2026-12-24 - v0.20.0

- background-tasks v0.7.0: align bash with Claude Code background shell model, add lossless foreground promotion, remove start/wait, and raise concurrency to 4

## 2026-12-23 - v0.19.10

- background-tasks v0.6.3: default wait/cancel to sole running task, return task list on unknown/ambiguous ID, and fix unhandled rejection on unknown wait ID

## 2026-12-23 - v0.19.9

- Add setup-repo skill for setting up repositories for long unattended Pi runs

## 2026-12-23 - v0.19.8

- goal v0.1.15: Reduce repeated review rounds and duplicate checks, undo unsubmitted check edits, and resume stopped goals

## 2026-12-23 - v0.19.7

- Add react-guardrails skill and expand web-browser with key.js, stop.js, clean-context nav, and header/cookie inspection

## 2026-12-23 - v0.19.6

- acp v0.1.8, agy-account-pool v0.1.1, background-tasks v0.6.2, cache-export v0.1.5, codex-edit v0.2.4, herdr-subagents v0.14.11, openai-account-pool v0.1.12, scheduler v0.2.2, worktree v0.5.4: fix edge-case bugs and prune redundant logic

## 2026-12-23 - v0.19.5

- claude-cage v0.4.5: fix guest committed state leak on write error and prune redundant logic

## 2026-12-22 - v0.19.4

- goal v0.1.14: Suggest a time target in the interview objective, as guidance rather than an acceptance item

## 2026-12-22 - v0.19.3

- background-tasks v0.6.1: Tell the agent to reply to a user message in text before it waits again
- Global instructions: ask before an action that costs money or makes something public, and treat an explicit request for an action as its approval.

## 2026-12-22 - v0.19.2

- Anthropic model guidance: limit repeated checks, announce slow commands, and verify other agents' objections instead of obeying them

## 2026-12-22 - v0.19.1

- goal v0.1.13: Reject ACP (AGY) review models before work starts and explain how Goal works

## 2026-12-22 - v0.19.0

- background-tasks v0.6.0: Add wait to block until a task ends or the user steers, and return only new output on repeat reads
- `code-review` delegates each review axis to its own independent read-only reviewer by default, and checks returned findings against the code. It reviews alone only without a subagent tool, on request, or for a one-file change of at most 30 lines.

## 2026-12-22 - v0.18.16

- goal v0.1.12: Clear a completed goal from the footer when the interview for a new goal starts

## 2026-12-22 - v0.18.15

- herdr-subagents v0.14.10: Isolate unit tests from the host Herdr pane to prevent stale state reports

## 2026-12-22 - v0.18.14

- goal v0.1.11: Tell the worker that a goal completed after its last reply, including in print mode on the next prompt

## 2026-12-21 - v0.18.13

- agy-account-pool v0.1.0: Manually switch Linux AGY logins via agy-pool or /agy_pool with Tab completion and Pi ACP reconnection

## 2026-12-21 - v0.18.12

- acp v0.1.7: Reconnect default agy provider on next turn after manual agy-pool account switch
- Add optional `pi-agy-account-pool` for manual Linux AGY account switching and next-turn session reconnection in `pi-acp`.

## 2026-12-21 - v0.18.11

- goal v0.1.10: Show a green completion message below the worker's last reply and keep a green complete status in the footer

## 2026-12-21 - v0.18.10

- goal v0.1.9: Keep debugging separate from verified checks and let the evaluator diagnose script-reported timeouts without fixed check or review deadlines.

## 2026-12-21 - v0.18.9

- goal v0.1.8: Identify the independent evaluator in goal feedback and include the review.log path.

## 2026-12-21 - v0.18.8

- goal v0.1.7: Stream the goal check and review agent to tail-able logs; kill the whole check process group on timeout or Escape

## 2026-12-21 - v0.18.7

- goal v0.1.6: Only the evaluator stops a goal: remove goal_block; fix_verify lets the evaluator correct the check files, relocked and run next round

## 2026-12-21 - v0.18.6

- goal v0.1.5: Resumed goals treat earlier check and review errors as stale

## 2026-12-21 - v0.18.5

- herdr-subagents v0.14.9: Herdr Subagents report protocol moved to the shared toolkit core; usage and configuration guides

## 2026-12-21 - v0.18.4

- goal v0.1.4: Goal evaluator thinking level via judge_thinking and judgeThinking

## 2026-12-21 - v0.18.3

- goal v0.1.3: Goal evaluator-only verdicts, resume for blocked goals, footer status during check and review

## 2026-12-18 - v0.18.2

- goal v0.1.2: Allow /goal resume to continue an active goal without resetting its failure count

## 2026-12-18 - v0.18.1

- goal v0.1.1: Keep each goal in its own locked directory, and let a goal list the Git repositories the judge sees

## 2026-12-18 - v0.18.0

- goal v0.1.0: Add /goal: a fixed interview writes a goal, and Pi keeps working until its check script and a decision-model judge both pass

## 2026-12-18 - v0.17.41

- Add android-ui skill and web-browser text snapshots that replace most screenshots; add long-run check, settle hook and guard

## 2026-12-17 - v0.17.40

- codex-edit v0.2.3: keep apply_patch inactive by default and resync editor tools on session_tree

## 2026-12-16 - v0.17.39

- Add architecture-audit skill, extend code-review efficiency and altitude checks, and tidy instruction-audit

## 2026-12-16 - v0.17.38

- Broaden global pushback guidance in AGENTS.md and deduplicate OpenAI provider note

## 2026-12-16 - v0.17.37

- acp v0.1.6: Default omitted is_multi_select in ask_question to single-select

## 2026-12-16 - v0.17.36

- cache-export v0.1.4: Report AGY whole-turn token usage and distinguish it from context size

## 2026-12-16 - v0.17.35

- acp v0.1.5: Improve native AGY session continuity, interactive answers and safe recovery
- Pi ACP: resume without replay, fork at verified steps, allow write-in answers with multi-select, and compact short local transcripts.
- Pi ACP: use session model and effort settings and the reported context window, avoid stale tool timers, and prevent automatic replay after disconnects.
- Pi ACP: keep reasoning and tools running when Enter queues a message. Use AGY steering instead of cancelling the active prompt.

## 2026-12-16 - v0.17.34

- acp v0.1.4: Fix Pi /compact on ACP models and preserve the active AGY session
- Pi ACP: run manual `/compact` in the current AGY conversation without replaying Pi history.

## 2026-12-16 - v0.17.33

- register Google provider instructions in AGY rules.json during postinstall

## 2026-12-15 - v0.17.32

- herdr-subagents v0.14.8: forward provider-instructions extension to child Pi; add per-family provider guidance
- Add `provider-instructions` root extension and `global/providers/{openai,anthropic,google}.md` guidance, injecting model-family instructions per request without persisting them to session history, shared with `/btw` and Herdr Subagents children.
- Refine `global/AGENTS.md` guidance for safe next steps, evidence-based revisiting of established facts, and explicit reporting of unrun verification checks.

## 2026-12-15 - v0.17.31

- worktree v0.5.3: Retry provider availability once when Pi falls back during a worktree switch
- Worktree: prevent automatic follow-ups on a fallback model after a session switch.

## 2026-12-15 - v0.17.30

- acp v0.1.3: Deliver steering mid-turn, stop false overflow compaction, and switch Pi sessions into worktrees via enter_worktree

## 2026-12-15 - v0.17.29

- worktree v0.5.2: Expose enter_worktree to Pi ACP so Antigravity sessions switch into worktrees

## 2026-12-15 - v0.17.28

- polish root README with first-run setup, quick start, and configuration

## 2026-12-15 - v0.17.27

- worktree v0.5.1: polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-12-15 - v0.17.26

- scheduler v0.2.1: polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-12-15 - v0.17.25

- openai-account-pool v0.1.11: polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-12-15 - v0.17.24

- codex-edit v0.2.2: polish pi.dev metadata, bilingual README, and annotated model-switch HiDPI demo

## 2026-12-15 - v0.17.23

- claude-cage v0.4.3: polish pi.dev metadata, bilingual README, architecture diagram, and HiDPI demo

## 2026-12-15 - v0.17.22

- cache-export v0.1.3: polish pi.dev metadata, bilingual README, and terminal-to-dashboard HiDPI demo

## 2026-12-15 - v0.17.21

- background-tasks v0.5.6: polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-12-15 - v0.17.20

- acp v0.1.2: polish pi.dev metadata, bilingual README, architecture diagram, and HiDPI demo

## 2026-12-15 - v0.17.19

- herdr-subagents v0.14.7: polish pi.dev metadata, bilingual README, and clean HiDPI demo video

## 2026-12-14 - v0.17.18

- acp v0.1.1: Report the real context size, keep the idle AGY process open, and start Pi from the cached model catalog. Root postinstall registers the global AGENTS.md as an AGY rule.
- Register the global `AGENTS.md` in AGY's `~/.gemini/config/rules.json` during postinstall when Antigravity CLI is configured, so AGY loads the same global rules.

## 2026-12-14 - v0.17.17

- acp v0.1.0: add Antigravity ACP provider with Pi-native tools, questions, context handoff, and Herdr integration

## 2026-12-14 - v0.17.16

- herdr-subagents v0.14.6: support attempt-scoped ACP report bridge
- The optional Pi ACP provider always launches AGY with `--dangerously-skip-permissions`, including Herdr children.
- Pi ACP renders AGY `ask_question` calls as Pi dialogs and continues the native turn with single- or multi-select answers.
- Disable `/btw` on Pi ACP and legacy Antigravity ACP models to keep side chats read-only and separate from the active agent.
- Add optional `@maxiaochao/pi-acp` for the official Antigravity CLI. Herdr child sessions can share their attempt-bound report tool with the ACP agent.

## 2026-12-11 - v0.17.15

- claude-cage v0.4.2: Keep the real failure and guest stream activity in diagnostics
- Claude Cage: record guest stream activity on timeouts and turn failures, and keep the real failure text in session diagnostics when Pi's visible error is replaced to suppress replay.

## 2026-12-11 - v0.17.14

- claude-cage v0.4.1: Use resettable stream inactivity timeouts and remove the fixed whole-turn deadline
- Claude Cage: treat Pi's timeout as a resettable stream-inactivity limit and remove the fixed 20-minute whole-turn cap, so active turns continue until completion or cancellation.

## 2026-12-11 - v0.17.13

- herdr-subagents v0.14.5: Refresh the idle parent's prompt cache during background runs; scope explorer delegation; drop the global verify instruction

## 2026-12-11 - v0.17.12

- background-tasks v0.5.5: Refresh the idle parent's prompt cache while tasks run; drop 30-minute progress turns
- instruction-audit: ask before recording rejected proposals in `docs/agents/instruction-audit.md`; unanswered proposals are not recorded.
- Toolkit Core: hidden prompt-cache refresh for an idle parent while background jobs run, shared by Background Tasks and Herdr Subagents. Background Tasks no longer sends 30-minute progress turns.
- Global instructions: match the surrounding code's naming, idiom, and comment density; the report rule asks for the verification commands run instead of telling the model to verify.

## 2026-12-11 - v0.17.11

- instruction-audit: fixed checklist; per-project decisions in docs/agents/instruction-audit.md
- instruction-audit: replace the run-time download of Anthropic's guides with a fixed checklist of the checks that proved useful on this toolkit; each project records the proposals it rejected in `docs/agents/instruction-audit.md`, which the skill reads before auditing.
- Release script: `release.sh` now turns the `Unreleased` section into the release entry, as the coordinated release already did, instead of leaving it below the new version.

## 2026-12-11 - v0.17.10

- Map instruction-audit guides to Pi; limit non-Claude targets to model-independent checks
- instruction-audit: map the guides' Claude Code and Claude API terms to Pi, and limit non-Claude targets such as Codex to the model-independent checks.

## 2026-12-11 - v0.17.9

- herdr-subagents v0.14.4: Base the stalled warning on session activity and show it in Fleet; add instruction-audit skill
- Add the `instruction-audit` skill: prompt and harness audits that follow Anthropic's current guides (fetched at run time, not bundled), add local skill-load counts from Pi sessions, and prefer turning enforceable rules into tests.

## 2026-12-11 - v0.17.8

- Shorten the global solution ladder; drop a repeated BTW prompt line
- Global instructions: replace the five-step solution ladder with one preference and its reason.
- BTW: drop a prompt line that repeated the tool list.

## 2026-12-11 - v0.17.7

- herdr-subagents v0.14.3: Tighten tool contracts and reviewer checklist; BTW prompt and summary fixes; skill audit fixes
- Docs: record the prompt-cache renewal problem for parent sessions that wait on background work, with current Pi 1.7 behavior and local evidence, in `docs/cache-renewal.md`. No behavior change.
- Skills: drop `allowed-tools` lists that named non-Pi tools; scope the try/catch rule in `prune-redundant-logic` to return-value codebases; limit the two-line cap in `anti-slop-comments` to inline comments; delegate `code-review` axes only when the diff repays it. A layout test now rejects non-Pi tool names in `allowed-tools`.
- Repository AGENTS.md: list `pi-claude-cage` in the install and update commands (enforced by a layout test), align the TAPD note with the skill, and drop stale merge and migration notes.
- BTW: Build the side prompt from the main session's prompt inputs, so each side request sends only the read-only tool and BTW changes instead of a second copy of the main system prompt. Summarize inside the existing side session, so the summary sees the main context and reuses its cache. Mark truncated answers and refuse to inject a truncated summary.
- Global instructions: absorb the remaining unique rules from a former `~/github/AGENTS.md` (final answers written for the reader, external-audience context, and when to stop versus continue a task).

## 2026-12-10 - v0.17.6

- background-tasks v0.5.4: Keep the automatic-completion waiting policy in a tool-scoped prompt rule and prevent foreground polling after start

## 2026-12-10 - v0.17.5

- herdr-subagents v0.14.2: Deepen explorer, reviewer, and worker Personas; add delegation guidance and read-only Bash limits
- Bundle a `code-review` skill adapted from `mattpocock/skills`. It adds a Correctness axis (line scan, removed behavior, callers, and a gap sweep) beside Standards and Spec, defaults to the current branch plus uncommitted changes, requires quoted rules for standards findings, and uses the Herdr `reviewer` severity scale.
- `prune-redundant-logic`: also flag new code that re-implements an existing helper. `code-review` now checks for blocking or repeated work added to startup or hot paths, and routes duplication and redundant checks to `prune-redundant-logic` instead of reporting them twice.
- Remove the retired `mermaid` skill from the bundle.
- Global instructions: move the implementation-review checklist into the Herdr `reviewer` Persona; the package layout test now rejects a stray Antigravity `skills/system/` directory.
- BTW: restrict the side chat to read-only tools (`read`, `grep`, `find`, `ls`) and move its prompt to `extensions/btw/prompt.md`. The prompt now frames BTW as a separate instance that shares the main context, answers directly, and sends file changes or commands back to the main conversation.
- Background Tasks: keep automatic-completion waiting in a tool-scoped prompt rule, reserve `list` and `output` for current decisions, and shorten the post-start reminder.

## 2026-12-10 - v0.17.4

- claude-cage v0.4.0: Use the Cage-managed account for each connection, track pinned upstream updates, and stabilize the date reminder for prompt caching.

## 2026-12-03 - v0.17.3

- herdr-subagents v0.14.1: Clarify background access limits in model-facing guidance
- Herdr Subagents: make the read-only background boundary discoverable before tool execution and identify `worker` as foreground-only without increasing model-facing prompt size.

## 2026-12-03 - v0.17.2

- Add bordered user message boxes

## 2026-12-03 - v0.17.1

- background-tasks v0.5.3: Move shell jobs to the shared Session Job Runtime and bundle private Core

## 2026-12-03 - v0.17.0

- herdr-subagents v0.14.0: Add read-only asynchronous runs on the shared Session Job Runtime
- Bundle the upstream Anti Slop code-comment hygiene skill as `anti-slop-comments`, preserving automatic selection and explicit `/skill:anti-slop-comments` invocation.
- Add a private bundled toolkit Core with one Session Job Runtime shared by Background Tasks and Herdr Subagents.
- Add read-only asynchronous Herdr batches with durable acceptance, automatic result delivery, one active batch per parent session, and unchanged foreground execution semantics.
- Codex Edit: recover uniquely matched, non-overlapping replacement chunks emitted out of source order while preserving safe rejection for ambiguous, overlapping, or stale patches.

## 2026-12-03 - v0.16.0

- herdr-subagents v0.13.0: Use exact parent resource loadouts with no-install diagnostics
- Herdr Subagents: replace child package-source resolution with strict parent resource loadouts. Personas now select exact installed packages, Extensions, and effective Skills by name. Children receive absolute local paths, inherit project trust, and do not fetch resources.
- Herdr Subagents: remove `defaultExtensions` and Persona Markdown resource lists. Isolate built-in tools from Extension-owned tools, make Codemode opt-in, preserve whole-package prompts/themes, and surface specific startup model or Provider errors.
- Herdr Subagents: accept manifest-less standalone parent Extensions, diagnose configured Packages skipped by no-install discovery, and retain pane-read failures as startup context.

## 2026-11-27 - v0.15.15

- background-tasks v0.5.2: Add concise pre-call guidance for long-running shell commands and waits
- Background Tasks: list the tool beside Bash in Pi's default system prompt and clarify the pre-call boundary for finite commands expected to exceed 30 seconds or long one-shot waits, while preserving the separate post-start anti-polling reminder.

## 2026-11-27 - v0.15.14

- cache-export v0.1.2: Improve cache miss policy, warm timing, and response-model attribution
- Cache Export: record observed OpenAI 30-minute/12-hour and Anthropic default-5-minute/1-hour cache policies, restart possible-TTL timing from completed cache warms, and use effective response models for cache-route diagnostics.

## 2026-11-26 - v0.15.13

- scheduler v0.2.0: Simplify schedule controls, remove manual trigger, add argument completion, and allow ID-free single cancellation
- Scheduler: simplify the Agent tool schema, remove manual triggering, add `/schedule` argument completion, and allow ID-free cancellation when one schedule is active.

## 2026-11-26 - v0.15.12

- background-tasks v0.5.1: Compose footer statuses safely and prevent foreground waiting after background starts
- Background Tasks: restore explicit guidance to end the turn after starting background work instead of using Bash sleeps or polling solely to wait.
- Background Tasks: publish shell counts through Pi's keyed status interface, compose arbitrary peer statuses, and treat the clickable footer as a self-detaching enhancement so other footer owners are not overwritten.
- Remove the bundled `show-me` and `html-artifact` skills.

## 2026-11-25 - v0.15.11

- claude-cage v0.3.0: Integrate Pi cache warming and cap upstream cache breakpoints at four

## 2026-11-25 - v0.15.10

- herdr-subagents v0.12.0: Keep Provider errors recoverable and stop queued work after hard failures

## 2026-11-25 - v0.15.9

- background-tasks v0.5.0: Add 30-minute aggregate progress turns and concise automatic-completion guidance
- Background Tasks: simplify the start reminder so agents continue independent work or end the turn instead of polling task status while completion remains automatic.
- Herdr Subagents: preserve Provider-error child sessions for in-pane correction, and stop queued work after a hard failure while already-running siblings finish.
- Bundle the personal OpenAI 12-hour cache extension for GPT-6 OpenAI Responses payloads; exclude GPT-5.6 and leave `openai-codex` unchanged because the ChatGPT-authenticated Codex backend does not provide the public Responses API contract.
- Claude Cage: expose only verified one-hour cache metadata for adaptive-thinking models, reuse Pi's CacheWarmer, let real turns preempt warming, and pin upstream PR #41 to prevent five-cache-breakpoint 400 errors after warm system-prompt updates.
- Background Tasks: send one aggregate status and captured-byte progress turn after every 30 idle minutes, without injecting log output.

## 2026-11-24 - v0.15.8

- claude-cage v0.2.0: Replace the socket daemon with one persistent bounded stdio connection per Pi runtime, transcript append synchronization, and fail-closed v1 migration

## 2026-11-24 - v0.15.7

- claude-cage v0.1.1: Diagram the host and guest architecture and explain pinned adapter upgrades.

## 2026-11-24 - v0.15.6

- Remove the bundled Agent Team skill and model roster, and streamline the default global agent instructions. Herdr Subagents tools are unchanged.

## 2026-11-24 - v0.15.5

- claude-cage v0.1.0: Add an optional Claude Cage provider with host Pi tools, a socket-activated guest worker, and Herdr Persona setup.
- Add optional `pi-claude-cage` (separate install; does not change the bundled loadout).

## 2026-11-23 - v0.15.4

- herdr-subagents v0.11.0: Fix false child exit detection on macOS when Herdr reports Pi only in argv0, and preserve the attempt ID on startup failure. (#32)

## 2026-11-17 - v0.15.3

- scheduler v0.1.2: Add a 20-second default interval for shorthand prompts
- Scheduler: add `/schedule <prompt>` with a 20-second default interval.

## 2026-11-17 - v0.15.2

- background-tasks v0.4.2: Keep multiline shell previews compact without changing script execution
- Global instructions: add a dedicated Subagent section requiring implementation reviewers to check for over-defensive code.
- Background Tasks: display multiline commands as compact continuous previews; keep script execution unchanged.

## 2026-11-16 - v0.15.1

- background-tasks v0.4.1: Fix bottom-footer shell controls and hide the footer during task inspection
- Background Tasks: put the clickable shell count on the bottom status row beside editor status; hide the entire footer while inspecting shells and restore it on close.

## 2026-11-13 - v0.15.0

- background-tasks v0.4.0: Replace Herdr task views and /bg commands with a local shell counter and details panel
- Background Tasks: replace task rows and Herdr panes with a compact shell counter and local list/details panel; remove all `/bg` commands. Click or Alt+J to inspect, select with arrows, and stop with `x`.

- Remove the built-in Herdr `analyst` Persona. Agent Team selects `reviewer` or `explorer` by task; migrate smoke/media configuration to `reviewer`. Existing `analyst` calls require a user-defined Persona or an explicit migration to a remaining role.

## 2026-11-05 - v0.14.8

- openai-account-pool v0.1.10: Reuse confirmed recovered accounts and wait once for concurrent recovery probes

## 2026-11-05 - v0.14.7

- background-tasks v0.3.1: Use descriptive task views and clarify captured logs and automatic completion waiting
- Background Tasks: use descriptive Herdr tab names, numbered pane names and visible task headers; clarify automatic per-task log capture before the first tool call.

## 2026-11-03 - v0.14.6

- herdr-subagents v0.10.1: Fail tasks whose prompt was never accepted instead of waiting forever

## 2026-11-03 - v0.14.5

- background-tasks v0.3.0: Report completion status and log paths for progressive inspection with bounded explicit output

## 2026-11-03 - v0.14.4

- worktree v0.5.0: Support sibling creation, preserve active sessions and safely resolve force removal by Git registration

## 2026-11-03 - v0.14.3

- herdr-subagents v0.10.0: Page compact run history with stable cursors and on-demand task summaries
- Worktree: create siblings from linked checkouts, continue already-active sessions, resolve safe removal by Git registration, and add an explicit non-interactive `remove --force` while retaining protected-checkout guards.
- Herdr Subagents: cursor-paged run-index history, with summaries fetched on demand.
- Background Tasks: send status/log paths only with progressive-inspection guidance, separate declaration/start prompts, and preserve running-task inspection plus bounded explicit output; no automatic log injection.

## 2026-10-29 - v0.14.2

- herdr-subagents v0.9.0: Add optional task thinking overrides with validated levels and user-requested override guidance

## 2026-10-29 - v0.14.1

- background-tasks v0.2.0: Add live read-only Herdr task views, exact widget navigation and real two-task terminal media

## 2026-10-29 - v0.14.0

- herdr-subagents v0.8.0: Add exact Fleet row click navigation and retain supported regression coverage with verified extension load completion

## 2026-10-28 - v0.13.17

- bundle the explicit-only mermaid skill for Markdown diagrams and text wireframes; prune global AGENTS.md guidance

## Historical unreleased notes before v0.13.17

- Claude Cage: replace the socket daemon with one persistent stdio Cage process per Pi runtime, bounded compact streaming, transcript append synchronization, and fail-closed v1 migration.

- Herdr Subagents: accept an optional per-task `thinking` override; `model` and `thinking` remain independently optional, and invalid thinking levels fail before child startup.
- Herdr Subagents: restore omitted current-contract regression coverage and simplify internal cleanup eligibility checks without adding damaged-record recovery.
- Background Tasks: replace the old widget-only media with a real Pi/Herdr recording of two jobs, click-to-pane navigation, live output and focus-aware tab cleanup.
- Herdr Subagents: click a Fleet task row to focus its exact pane; retain keyboard navigation. Consolidate stale legacy tests into the maintained suite and verify silent-child completion by explicit report/exit events instead of idle status or added delays.
- Background Tasks: inside Herdr, show each task's command and live output in a read-only pane of one per-session tab that closes when no task runs; click a widget task row or run `/bg watch <id>` to jump to its pane. Execution stays local and unchanged.
- Move the personal `mermaid` skill into the toolkit's bundled skills, preserving explicit-only invocation.
- Clarify Mermaid preview verification and examples for choosing diagrams versus text wireframes; drop Pi-terminal rendering rules.
- Prune global AGENTS.md: drop no-op lines, merge the anti-sycophancy rules into one positive instruction, and scope worktree isolation to changes spanning more than one module.

## 2026-10-27 - v0.13.16

- refine global verification and skill-boundary guidance; require independent evaluation and direct correction of flawed premises

## 2026-10-27 - v0.13.15

- worktree v0.4.2: support removing multiple worktrees in order
- Allow bundled pi-worktree to remove multiple worktrees in one command.

## 2026-10-26 - v0.13.14

- herdr-subagents v0.7.6: Esc in a child waits abortGraceSeconds (default 30) for a correction before publishing child_aborted

## 2026-10-26 - v0.13.13

- background-tasks v0.1.2: restrict background tasks to model-only and use concise automatic-notification guidance

## 2026-10-23 - v0.13.12

- worktree v0.4.1: return the worktree root from already-active nested directories

## 2026-10-23 - v0.13.11

- openai-account-pool v0.1.9: classify forced refresh failures and prevent output replay

## 2026-10-23 - v0.13.10

- codex-edit v0.2.1: preflight path hierarchy conflicts and preserve moved-file permissions

## 2026-10-23 - v0.13.9

- cache-export v0.1.1: correct request timing, usage scope and historical cache evidence

## 2026-10-23 - v0.13.8

- herdr-subagents v0.7.5: bound missing-report recovery and close unconfirmed child outcomes
- Cache Export: use request timing and historical, non-secret cache-policy observations; separate auxiliary usage, mark unknowns, and resolve exports against the session cwd.
- BTW: seed main and restored side history through SessionManager instead of transient agent state.
- Herdr Subagents: one durable child-side missing-report reminder; terminal diagnostics for unconfirmed results, cancellation, and final errors without parent-side wake-up logic.
- Codex Edit: preflight file/parent conflicts before writing and preserve ordinary file permissions on moves.
- OpenAI Account Pool: classify forced-refresh failures consistently and prohibit authentication repair after output delivery.
- Worktree: return the worktree root from already-active nested directories.
- web-browser: refuse profile mutation while Chrome is active, including another port or missing launcher state.

## 2026-10-23 - v0.13.7

- openai-account-pool v0.1.8: fix stranded account-pool references after removal and recover email labels

## 2026-10-22 - v0.13.6

- background-tasks v0.1.1: batch unread completions at tool boundaries, preserve interrupted runs, and provide non-polling startup guidance

## 2026-10-22 - v0.13.5

- herdr-subagents v0.7.4: preserve Codex patch editing in child allowlists and hide the parent shortcut footer hint
- Herdr Subagents: hide the child parent-navigation footer hint while keeping `Alt+P`, `/parent`, and other extensions' editor status.
- Herdr Subagents: permit `apply_patch` in edit-capable child CLI allowlists so editor switching does not remove the only active editing tool; preserve read-only limits and native fallback.

## 2026-10-22 - v0.13.4

- herdr-subagents v0.7.3: keep Persona selection lists concise

## 2026-10-21 - v0.13.3

- codex-edit v0.2.0: persist personal routing rules in the Pi agent directory across package updates
- Codex Edit: read persistent personal routing overrides from `~/.pi/agent/codex-edit.json` (respecting `PI_CODING_AGENT_DIR`), shared by parent sessions and explicitly configured subagents; validate user settings and preserve the bundled defaults.

## 2026-10-21 - v0.13.2

- make agent-team user-invoked only and add post-release workflow/npm/tarball verification

## Unreleased

- Global instructions: add cognitive objectivity and anti-sycophancy rules for leading questions, independent verification, and direct correction.
- Global instructions: consolidate verification and completion criteria, clarify skill inspection exceptions, and remove duplicate simplicity guidance while preserving ASD-STE100 requirements.

- Background Tasks: fix tool exposure to `model-only` and shorten startup guidance to English, emphasizing automatic notification without sleep or polling.

- OpenAI Account Pool: clear stranded `openai-codex` references after deleting the last real account and on startup, including stale membership left by external credential deletion.
- OpenAI Account Pool: recover email labels from both profile and root-level token claims; cover removal persistence and last-account cleanup through the production extension and Pi credential cache.
- Background Tasks: expose the approved non-polling startup guidance to direct and Codemode callers. Retain results after a user interrupt without restarting the agent, then hand them to the next user-message run; verify native tool batches, interrupts and compaction cancellation without changing Pi itself.
- Background Tasks: merge unread completions at the next safe tool boundary, consume pending reminders on terminal-output reads, and show actual completion times. Preserve automatic idle notification without adding a pause switch or changing Herdr execution/global queue settings.
- Background Tasks: reduce busy-session notification checks with exponential backoff capped at 30 seconds, without expiring unread results or delaying normal tool-boundary delivery.

- Herdr Subagents: show only Persona names and descriptions in model-facing selection lists, preserving diagnostics and detailed user-facing inspection.
- Make Agent Team user-invoked only through `/skill:agent-team`, hidden from automatic model selection.
- Add `npm run release:check -- vX.Y.Z` to wait for GitHub publication and verify exact npm versions, remote tags, integrity, and all tarball contents against the release commit, including coordinated child releases.

## 2026-10-21 - v0.13.1

- herdr-subagents v0.7.2: clarify final answer submission through subagent_report
- Herdr Subagents: clarify that child tasks must finish through `subagent_report`, not a normal text reply; remove the process-exit condition from the report instructions.

## 2026-10-20 - v0.13.0

- background-tasks v0.1.0: bundle background shell tasks with runtime limits, bounded logs, completion notifications and /bg controls
- Bundle and enable `@maxiaochao/pi-background-tasks` by default: managed shell jobs, Bash-aligned bounded output, completion followUps, `/bg` controls and an above-editor status widget. Keep the standalone package available as an alternative installation. The toolkit now requires Pi 1.3.0 or later.

## 2026-10-20 - v0.12.2

- herdr-subagents v0.7.1: clarify Persona responsibilities and dispatch guidance
- Clarify Herdr Persona selection and instructions: broad independent reviewer, codebase explorer, file-changing worker, and neutral charter-driven agent-team analyst. Make the Agent Team skill explicitly select analyst when dispatching through Personas.

## 2026-10-19 - v0.12.1

- herdr-subagents v0.7.0: add global and project default extension sources with Persona overrides
- Add Herdr Subagents `defaultExtensions` in global/project settings as a fallback below Persona-specific extension lists, with replacement semantics, explicit `[]` clearing, source diagnostics, and real child-loading coverage.

## 2026-10-15 - v0.12.0

- herdr-subagents v0.6.0: require explicit task Personas and clarify concise tool descriptions
- Require an explicit Herdr Subagents Persona for every new task, clarify concise tool descriptions, and identify tasks with conflicting write access in parallel requests.

## 2026-10-15 - v0.11.22

- herdr-subagents v0.5.4: preserve configured model and authentication extensions in isolated real-Herdr smoke tests
- Herdr Subagents: preserve configured models and explicit authentication extensions in isolated real-Herdr E2E tests instead of losing account-pool setup.

## 2026-10-15 - v0.11.21

- simplify Agent Team to config-driven orchestration with persistent investigation records and optional extra review

## 2026-10-14 - v0.11.20

- herdr-subagents v0.5.3: allow optional Pi-native tool exposure while inheriting Pi defaults when unset

## 2026-10-14 - v0.11.19

- herdr-subagents v0.5.2: stop Pi startup from scanning historical runs or closing recorded Herdr tabs

## 2026-10-14 - v0.11.18

- simplify global worktree isolation guidance

## 2026-10-14 - v0.11.17

- openai-account-pool v0.1.7: fix the session account marker after successful requests and failover

## 2026-10-14 - v0.11.16

- openai-account-pool v0.1.6: clarify deterministic priority and session account status

## 2026-10-14 - v0.11.15

- openai-account-pool v0.1.5: make the current-account marker session-local and hide it until the session uses Codex
- make the OpenAI Account Pool `●当前` marker session-local and hide it before the session uses Codex

## 2026-10-14 - v0.11.14

- herdr-subagents v0.5.1: fix focus-safe run cleanup and compact report output
- fix Herdr Subagents so completed child Pi panes remain inspectable while focused and close cleanly after focus leaves, without raw ANSI fragments from forced TUI exits
- keep large Subagent results on disk while showing compact report calls and one result path per task to the parent model

## 2026-10-14 - v0.11.13

- openai-account-pool v0.1.4: hide the redundant next-session marker when it matches the current account
- hide the redundant OpenAI Account Pool `★下次` marker when it matches `●当前`

## 2026-10-14 - v0.11.12

- scope release checks to changed packages and skip unchanged Herdr validation

## Unreleased

- Agent Team: make the main agent responsible for config-driven dispatch, result collection, and investigation records; use configured role charters as the single source of truth and make role rotation, extra replication, and open attack rounds optional.
- Keep release-routing test fixtures independent of changes since the latest root release tag.
- OpenAI Account Pool: restore `●本会话` after successful requests and failover across fresh command contexts; status and preference commands no longer reinstall the session provider.
- Scope child and root release checks to their owned code, and run Herdr tests or the real Agent smoke only when Herdr is the target or changed since the previous root release.
- OpenAI Account Pool: keep deterministic account priority and show it as `★首选`, separately from the session-local `●本会话` account; automatic mode uses account order rather than random selection.

## 2026-10-14 - v0.11.11

- openai-account-pool v0.1.3: defer account preference changes to new sessions for prompt-cache stability
- OpenAI Account Pool: apply `/codex_pool use` only to new sessions and subagents, preserving the current session's account for prompt-cache stability and labeling the global choice as `★下次` in status.

## 2026-10-14 - v0.11.10

- openai-account-pool v0.1.2: document that toolkit 0.11.9 was the last version to embed this package
- Stop enabling `openai-account-pool` in `pi install npm:@maxiaochao/pi-toolkit`: the toolkit tarball and default loadout no longer contain it, and its source stays an independently installable child package.
- Document which five child packages a toolkit install enables by default and which child stays a separate install. The toolkit README no longer describes Todo.

## 2026-10-14 - v0.11.9

- bundle openai-account-pool v0.1.1: publish the initial OpenAI Codex account pool and fix coordinated initial-release detection

## 2026-10-14 - v0.11.8

- bundle openai-account-pool v0.1.0: add OpenAI Codex account pooling with safe quota failover and live usage status
- bundle the OpenAI Account Pool package
- Add `@maxiaochao/pi-openai-account-pool` with `/codex_pool`, which pools several ChatGPT Plus/Pro logins behind `openai-codex` and continues a request on the next usable account when one proves it is out of quota.
- Let `node scripts/capture-package-media.mjs <slug>` regenerate media for selected packages, and render Chinese output with a CJK font.

## 2026-10-13 - v0.11.7

- bundle herdr-subagents v0.5.0: simplify lifecycle to one report-first state machine with strict serial and bounded read-only parallel execution

## 2026-10-13 - v0.11.6

- add a Why column to the child package table in README

## 2026-10-13 - v0.11.5

- bundle herdr-subagents v0.4.14: allow explicit extension sources with native Pi package semantics and reliable cleanup checks

## 2026-10-12 - v0.11.4

- bundle herdr-subagents v0.4.13: fix stale-idle child startup race and require real Herdr E2E release smoke

## 2026-10-12 - v0.11.3

- harden coordinated publishing and make local release checks authoritative

## Unreleased

- detect initial child-package releases from their coordinated changelog update so CI does not skip npm publication when `package.json` remains at its predeclared `0.1.0`

- Add opt-in Herdr Subagents persona extension sources, including npm/git Pi packages, with saved restart configuration and documented native package-resource semantics.
- Harden Herdr Subagents cleanup checks with condition-based waits, lock/focus regressions, and retained failure diagnostics; keep production cleanup behavior unchanged.
- Fix Herdr Subagents startup failures caused by stale idle observations and require real child-Agent smoke tests before releasing that package.

- Replace split child/root publishing with one idempotent root-tag workflow, make final-version local checks authoritative, keep CI publication-only, and remove timing-sensitive Herdr lifecycle assertions.

## 2026-10-12 - v0.11.2

- bundle herdr-subagents v0.4.12: enable codemode for child agents while preserving persona tool boundaries
- Enable `codemode` for bundled Herdr Subagents children while preserving persona tool boundaries.

## 2026-10-12 - v0.11.1

- bundle herdr-subagents v0.4.11: add architecture documentation and clear-output guidance evaluation

## 2026-10-12 - v0.11.0

- bundle worktree v0.4.0: Replace CLI start and prepare with the create-only command
- Replace `pi-worktree start` and `pi-worktree prepare` with the create-only `pi-worktree create` CLI; `/worktree start` and `enter_worktree` continue to switch the current Pi session.

## 2026-10-12 - v0.10.24

- bundle herdr-subagents v0.4.10: Stabilize concurrency checks and cancellation synchronization on slower CI runners.

## 2026-10-12 - v0.10.23

- bundle herdr-subagents v0.4.9: Stabilize concurrency checks on slower CI runners.

## 2026-10-12 - v0.10.22

- bundle herdr-subagents v0.4.8: make blocking behave identically in serial and parallel runs and let respond continue a named failed task from its saved session
- bundle Herdr Subagents runtime telemetry and concurrent historical-resume lifecycle fixes without conflating Herdr UI blocking with business blocking
- bundle Herdr Subagents failed-task continuation: answer a named failed task from its saved Pi session while its batch still runs, without closing shared tabs or restarting queued siblings
- bundle the Herdr Subagents three-outcome child contract (`completed`, `blocked`, `failed`): blocking now works identically in serial and parallel runs, keeps queued work with the batch that owns it, and always needs an explicit task number to answer

## 2026-10-10 - v0.10.21

- bundle herdr-subagents v0.4.7: fix blocked-run scheduling and limit interactive blocking to serial runs
- bundle the Herdr Subagents blocked-dispatch deadlock fix, serial-only interactive blocking, structured concurrent `missing_input` failures, and flexible run ID controls

## 2026-10-10 - v0.10.20

- bundle herdr-subagents v0.4.6: reduce global prompt noise by keeping Subagent workflow guidance in tool descriptions

## 2026-10-10 - v0.10.19

- bundle codex-edit v0.1.10: remove redundant apply_patch prompt metadata

## 2026-10-10 - v0.10.18

- allow models to invoke Agent Team autonomously for costly decisions and long evidence-chain investigations

## 2026-10-10 - v0.10.17

- bundle herdr-subagents v0.4.5: fix transient retry lifecycle, attempt isolation, and recovery semantics
- bundle Herdr Subagents lifecycle and attempt-isolation fixes so provider retries cannot create false failed tasks or overwrite newer attempts

## 2026-10-10 - v0.10.16

- tapd skill: handle large attachment timeouts without misdiagnosing download failures

## 2026-10-09 - v0.10.15

- redesign the TAPD skill around executable workflows, explicit workspace and JSON contracts, and safe attachment handling

## 2026-10-09 - v0.10.14

- bundle worktree v0.3.2: continue Agent tasks automatically after switching into a worktree

## 2026-10-09 - v0.10.13

- bundle worktree v0.3.1: show a persistent in-conversation confirmation after switching worktrees

## 2026-10-09 - v0.10.12

- bundle worktree v0.3.0: automatically move Agent conversations into prepared worktrees without external Harness support

## 2026-10-09 - v0.10.11

- bundle herdr-subagents v0.4.4: return failed foreground batches early while surviving subagents continue in background

## 2026-10-09 - v0.10.10

- require real Chrome frontend verification and remove the redundant chrome-cdp skill
- Require real Chrome click, screenshot, and behavior verification through `web-browser` for frontend feature development, and remove the redundant `chrome-cdp` skill.

## 2026-10-09 - v0.10.9

- bundle scheduler v0.1.1: add clear-all controls and multi-line widget coexistence

## 2026-10-09 - v0.10.8

- bundle worktree v0.2.0: add current-session worktree switching for users, Agents, and SDK Harnesses
- Improve Scheduler with clear-all controls and a visible above-editor row for every active schedule, separate from the below-editor Herdr Fleet.
- Bundle the Worktree Extension with `/worktree start`, the `enter_worktree` Agent Tool, and the structured Harness workspace-switch protocol.
- Add the idempotent `pi-worktree prepare --json` machine interface so the CLI remains the single implementation for worktree creation and reuse.

## 2026-10-09 - v0.10.7

- bundle scheduler v0.1.0: add session-scoped interval prompts with Agent and user controls
- Add the bundled and independently installable `@maxiaochao/pi-scheduler` package for session-scoped interval prompts, manual triggering, lightweight TUI status, and shared Agent/user controls.

## 2026-10-09 - v0.10.6

- bundle herdr-subagents v0.4.3: add per-run status, neutral analyst persona, and tool-agnostic Agent Team protocol
- Add per-run Herdr Subagents status queries so background review gates can inspect one run without polling the full history archive.
- Make Agent Team a tool-agnostic concurrent review protocol, decouple models from rotating methodological roles, and add a neutral read-only analyst persona.
- Remove Todo from the default toolkit bundle and loadout; users who want its progress UI can install `@maxiaochao/pi-todo` explicitly.

## 2026-10-08 - v0.10.5

- bundle herdr-subagents v0.4.2: add Alt+P and /parent controls to return from child Agents
## 2026-10-08 - v0.10.4

- bundle herdr-subagents v0.4.1: targeted cancellation, live token polling, and idempotent tab cleanup

## 2026-10-08 - v0.10.3

- bundle herdr-subagents v0.4.0: add the live compact Fleet footer with authoritative metrics and refreshed media
- Add the responsive below-editor Herdr Fleet monitor with real personas, task states, cumulative active durations, and authoritative child Pi token totals, including event-driven live updates and safe partial-JSONL handling.
- Color running Fleet rows yellow and completed rows green, compact the shared metrics column instead of pushing it to the terminal edge, and update the published media with focus restoration after capture.

## 2026-10-08 - v0.10.2

- bundle herdr-subagents v0.3.0: split execution and control tools and unify task runs
- Bundle the Herdr Subagents execution/control tool split and unified non-empty `tasks` input for single and multi-task runs.

## 2026-10-08 - v0.10.1

- bundle herdr-subagents v0.2.1: add default thinking configuration and inline Herdr workflow video
- remove the bundled `calldiff` skill
- add merged global/project `defaultThinking` for Herdr Subagents, below persona-specific thinking and above parent-session fallback
- embed the Herdr workflow video directly in the GitHub README, retain the reproducible WebM source, and remove the GIF preview
- document every Herdr Subagents settings and persona option, accepted values, defaults, configuration paths, examples, and exact precedence
- add a full real-time Herdr Subagents WebM recording that focuses every child Agent pane before returning to the parent summary

- replace the rendered Herdr transcript demo with a real UI recording of a parent Pi conversation opening and completing three concurrent interactive Agent panes

## 2026-10-08 - v0.10.0

- bundle herdr-subagents v0.2.0: replace Tiny Subagent with visible interactive Herdr agents and durable batch workflows
- replace Tiny Subagent's hidden print/shell execution with Herdr Subagents: visible interactive Pi Agents, one exclusive on-demand pane per task, Fleet keyboard navigation, durable blocked/history continuation, parent-session cancellation, and focus-safe batch tab cleanup
- fix Herdr Subagents Fleet state after blocked responses, preserve the active task widget while later background runs queue, and share ownership, pane-allocation, and status-reduction logic across recovery paths

## 2026-10-08 - v0.9.6

- bundle codex-edit v0.1.9: install the pinned Pi runtime for clean-runner publication tests
- install the pinned Pi test runtime on clean publication runners before executing Codex Edit integration checks

## 2026-10-08 - v0.9.5

- bundle codex-edit v0.1.8: fix repeated same-path updates and publish reproducible benchmark evidence
- harden bundled Codex Edit for repeated updates to one path and add mandatory native-vs-Codex and released-vs-local comparisons over a growing regression corpus
- generate and bundle the latest Codex Edit Markdown and self-contained HTML test report on every test run
- commit the completed 100-task benchmark evidence and make report generation deterministic on clean checkouts

## 2026-09-30 - v0.9.4

- retain Codex Edit in the root toolkit while restoring `@maxiaochao/pi-codex-edit` as an independently installable child package; both distributions share the implementation under `packages/codex-edit`
- align repeated-region hunk matching with Codex by selecting the first match at or after the current cursor
- reorganize the repository as an npm workspace: todo, cache-export, codex-edit, tiny-subagent, and worktree own their source, docs, tests, versions, and child-package releases while the root manifest loads their entrypoints directly; BTW remains root-only
- expand every child README with motivation or upstream alignment, usage examples, screenshots and animated demos captured from the real implementation; document Cache Export's alignment with Hugging Face Tau
- coordinate child and toolkit releases from one commit with two version updates, two tags, and one atomic push so standalone and bundled users cannot receive mismatched source revisions

## 2026-09-30 - v0.9.3

- refine global agent guidance and add repository issue, triage, and domain instructions

## 2026-09-30 - v0.9.2

- show contiguous queue positions in the todo widget while retaining stable internal task IDs

## 2026-09-30 - v0.9.1

- redesign the todo lifecycle with plan replacement, cancellation, automatic advancement, active-only widget rendering, concise model guidance, and deterministic state tests

## 2026-09-30 - v0.9.0

- merge the Codex-style apply_patch extension into the toolkit (from the standalone @maxiaochao/pi-codex-edit v0.1.6): it now ships as extensions/codex-edit/ registered in pi.extensions, its parser and model-routing tests join npm test, and the separate package, release script and publish workflow are removed

## 2026-09-24 - v0.8.2

- tapd skill: document the safe attachment-download flow for the short-lived signed URLs (re-fetch the URL for every attempt, download to .part with curl --fail --location --retry 3, reject text/error bodies before resuming, accept only 206 with a matching Content-Range, then verify size and zip integrity before renaming); it is a local addition on top of the `tapd skill init` output, recorded in AGENTS.md

## 2026-09-24 - v0.8.1

- lowercase the herdr skill name in its description and H1 (a deliberate local edit over the upstream v0.9.1 copy, now recorded in NOTICE, README and AGENTS.md); drop the stale `herdr --skill` pointer from the agent-team skill

## 2026-09-24 - v0.8.0

- add the agent-team skill: cross-vendor adversarial review in herdr panes, with the model roster in skills/agent-team/models.json

## 2026-09-24 - v0.7.2

- bundle the calldiff skill (copied verbatim from tanishqkancharla/calldiff, MIT, pinned to a main commit since upstream has no release tags) for call-stack diffs across git commits; the previous v0.7.1 tarball was briefly unavailable on the registry right after publish and is now served normally

## 2026-09-24 - v0.7.1

- bundle the herdr skill (copied verbatim from herdrdev/herdr v0.9.1, Apache-2.0) for driving the Herdr terminal multiplexer from inside a pane; move the tapd CLI skill from .claude/skills into skills/ so it ships with the package

## 2026-09-23 - v0.7.0

- bundle the pi-worktree skill documenting the CLI for agents (the isolation loop, and which commands need an interactive terminal); fix pi-worktree: the .gitignore check tested a path form that never matched the directory-only .worktrees/ pattern, so the rule was re-appended on the first run in every repo and that self-inflicted edit then triggered the uncommitted-changes prompt

## 2026-09-22 - v0.6.1

- maintenance release

## 2026-09-22 - v0.6.0

- bundle the show-me skill for visual explanations (derived from humanlayer/skills, MIT), invoked explicitly with /skill:show-me

## 2026-09-15 - v0.5.3

- fix pi-worktree remove: worktrees with initialized submodules now remove via forced retry; dirty worktrees confirm the discard explicitly before removal; worktrees whose directory is already gone now prune their stale registration and clean up the branch

## 2026-09-11 - v0.5.2

- fix btw: side-session and summarize passed a nonexistent `modelRegistry` option to `createAgentSession`, so a fresh ModelRuntime was created that didn't know extension-registered providers (e.g. volcengine-plan) and prompting failed with "No API key found"; now the main session's ModelRuntime is reused via `modelRuntime`

## 2026-09-11 - v0.5.1

- fix pi-worktree: remove now cleans up the branch automatically — merged branches are deleted without prompting, unmerged ones confirm once (one prompt covers both worktree removal and branch deletion), so recreating the same name no longer silently reuses a stale branch

## 2026-09-11 - v0.5.0

- fix pi-worktree: new worktrees now branch from the current branch instead of a stale origin/main (worktree content no longer misses current work); add start --base <ref> to branch from an explicit ref

## 2026-09-11 - v0.4.0

- bundle the chrome-cdp skill for attaching to a live Chrome with remote debugging (derived from pasky/chrome-cdp-skill, MIT); pi-worktree: add explicit start subcommand and skip dirty-workspace prompt when reusing an existing worktree

## 2026-09-11 - v0.3.0

- add pi-worktree CLI: one-command worktree + Pi launch with list/info/out/remove/prune and bash completion (postinstall to ~/.local/bin)

## 2026-09-09 - v0.2.6

- fix cache export: segment-view tooltip and event markers now show global request numbers (aligned with the x-axis) instead of relative 1-based; e2e asserts real tooltip values

## 2026-09-09 - v0.2.5

- fix cache export: segment views lost the hover tooltip (it rendered inside the hidden all-history section); move to one page-level tooltip; e2e now asserts real rendering

## 2026-09-09 - v0.2.4

- fix cache export: hover tooltips now work across segment breaks; context segments also break on model changes; add headless-browser e2e tests

## 2026-09-08 - v0.2.3

- add cache export Context segment views

## 2026-09-03 - v0.2.2

- let the focused `/btw` overlay scroll its full transcript with Up/Down and PageUp/PageDown

## 2026-09-02 - v0.2.1

- update global agent instructions for harness-native file editing
- remove the HTML artifact output preference from the global instructions

## 2026-09-02 - v0.2.0

- bundle the Apache-2.0 `web-browser` skill for Chrome/Chromium CDP automation
- auto-detect Linux/macOS browsers and Windows Chrome when running under WSL
- include the skill's `ws` runtime dependency and document its release checks

## 2026-09-02 - v0.1.9

- add the `/btw` side-chat extension
- bundle the `nightowl` theme
- select `nightowl` during npm postinstall only when no theme is configured


- fix cache export branch attribution and update HTML artifact guidance

## 2026-08-21 - v0.1.7

- add the html-artifact skill for interactive HTML explanations and codebase visualizations
- register and package the skill for Pi discovery
- prefer `.cache/html/` for generated temporary HTML artifacts


- expand global agent guidance and reuse-before-writing rules

## 2026-08-18 - v0.1.5

- fix cache rebuild attribution and cache retention reporting

## 2026-08-18 - v0.1.4

- tbd

## 2026-08-18 - v0.1.3

- tbd

## 2026-08-18 - v0.1.2

- tbd

## 2026-08-18 - v0.1.1

- tbd

## Unreleased

- redesign bundled Todo as a branch-local execution plan with lifecycle-only model actions, expected-current guards, serialized calls, preserved branch history, and a live current-plan widget
- let `/cache_export` switch between all history and individual compaction-defined Context segments, defaulting to the latest segment; cache-hit cumulative lines reset at compaction or model boundaries
- add the independent `@maxiaochao/pi-codex-edit` package with model-aware Codex-style `apply_patch`
- include the benchmark summary and interactive HTML architecture explainer

## 2026-08-18 - v0.1.0

- initial release: todo extension + cache_export dashboard
