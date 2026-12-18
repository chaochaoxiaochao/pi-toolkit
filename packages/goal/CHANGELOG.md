## Unreleased

- Add `/goal <task>` with a fixed five-question interview that writes `.pi/goals/<name>.md` and an acceptance test.
- Add `/goal start`, `status`, `resume` and `stop`. The goal's check runs each time Pi settles; three failures in a row block the goal.
- Lock the goal file and its protected paths while a goal is active, and block the goal if one changes.
