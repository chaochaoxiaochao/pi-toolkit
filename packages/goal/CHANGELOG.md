## 2026-12-18 - v0.1.0

- Add /goal: a fixed interview writes a goal, and Pi keeps working until its check script and a decision-model judge both pass
- Add `/goal <task>` with a fixed five-question interview that writes `.pi/goals/<name>.md` and an acceptance test.
- Add `/goal start`, `status`, `resume` and `stop`. The goal's check runs each time Pi settles; three failures in a row block the goal.
- Each send-back names its reason: the check script failed, or the judge rejected the change. The start message tells the model nobody answers questions while the goal runs.
- Skip the check, without counting a failure, when the run was aborted or the model call failed after Pi's retries.
- Lock the goal file and its protected paths while a goal is active, and block the goal if one changes, including right after any tool call.
- Require a judge: after the check passes, a decision (classifier) model answers one yes/no question per rubric item, and each item needs the pass probability (default 0.9).
- Read `judgeModel` and `passProbability` from `~/.pi/agent/goal.json`; a goal file can override them with `judge_model`, `pass_probability` and `max_failures`.
