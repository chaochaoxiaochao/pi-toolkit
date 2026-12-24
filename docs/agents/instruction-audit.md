# Instruction audit decisions

Audit proposals rejected for this repository. The `instruction-audit` skill reads this file and does not re-propose a recorded item unless the evidence behind the decision changed.

| Topic | Decision and reason |
|---|---|
| Background Tasks anti-polling guideline and start notice | Keep. They fix an observed failure where the model polled `list`/`output` or fell back to Bash `sleep` after starting or backgrounding a task (`wait` was retired after aligning with Claude Code's unified `bash` + 120s auto-background model). |
| TAPD read-back after writes | Keep. Writes go through an external CLI; the read-back is the only confirmation. |
| Worktree ask rule in global instructions | Keep. User preference. |
| BTW summary context | Keep the inherited conversation context; do not give the summary a separate minimal prompt. |
| Read-only Persona `bash` sandbox | Not planned (issue #34). Prompt restriction plus documentation is the chosen design. |
| Cache renewal during background waits | Hidden refresh in Toolkit Core, no timed model wakes; see `docs/cache-renewal.md`. Do not re-propose periodic wakes. |
| Caps, timeouts, concurrency limits, token and billing accounting | Change only with measurements, not from an audit. |
| Users' Persona config (`herdr-subagents.json`) and `models.json` | User-owned; never part of the diff. |
