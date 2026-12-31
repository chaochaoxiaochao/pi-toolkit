# Goal configuration

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) · [Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.md)

Example: [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json). Merge the fields you need into `~/.pi/agent/goal.json`. Do not overwrite an existing file blindly.

```json
{
  "judgeModel": "openai-codex/gpt-6.3-astra",
  "judgeThinking": "medium"
}
```

`judgeModel` is an **interview recommendation**, not a runtime override. Without it, the interview lists available chat models. The accepted goal file sets the independent reviewer. Check that the example model is available to you, supports tools and can run in a side session. ACP models such as `agy/...` cannot review: the interview does not offer them, and start rejects them.

`judgeThinking` is the evaluator thinking level for goals whose file has no `judge_thinking`. The level is fixed when a goal starts or resumes, and the interview recommends it.

## Project file

Put [goal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/goal.md) · [check.sh](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/examples/greet/check.sh) together under `.pi/goals/greet/`. Each target repository needs an initial commit. The goal root is the directory where Pi runs.

| Field | Rule |
|---|---|
| `check` | Required Bash command. Exit 0 passes, 124 reports `timed_out`, other nonzero codes fail. Use an explicit `cd` if needed. |
| `publish` | Required: `allowed` or `forbidden`. This is an instruction, not an OS permission check. |
| `judge` | Required multiline string, one criterion per line. |
| `judge_model` | Required `provider/model`; does not follow a change to the worker model. |
| `judge_thinking` | Optional evaluator thinking level: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. Overrides `judgeThinking` in `goal.json`; without either, Pi uses its default. Pi lowers a level the model does not support. |
| `max_failures` | Positive integer, default 3. |
| `repos` | Nonempty list of relative Git repository paths. Defaults to `[.]`. Include nested repositories explicitly for Git evidence. |
| `protect` | Optional list of extra files to lock; the goal directory is already locked. |

Include nonempty `## Objective`, `## Done`, `## Off limits` and `## Report` sections. Do not edit the criteria during a run. Review the check before the interview executes it.

## Evaluator

Choose a chat model with Pi side-session and tool support using `provider/model`. Start checks model availability before running the initial check. Only a timeout triggers review at startup.

For a directory goal, use `check: bash "$GOAL_DIR/check.sh"`. The working directory stays at the project root. `GOAL_DIR` points to a fresh copy of the locked goal directory. Resolve helpers relative to that path, not the project’s `.pi/goals/` directory. Keep only regular files and directories there; links and special files cannot be copied. Files listed in `protect` outside that directory are not copied.

The exact legacy command `bash .pi/goals/<name>/check.sh` also runs from the copy. Other shell commands are not rewritten: replace hard-coded paths yourself. Lone `.md` goals have no copy.

Goal sets no overall deadline for the check or evaluator. Provider request limits still apply. Put timeouts on steps that can hang in `check.sh`. Reserve exit 124 for a timeout and propagate it to the top-level command. For example, with GNU `timeout`:

```bash
timeout 120s ./wait-for-service || {
  rc=$?
  if [ "$rc" -eq 124 ]; then echo "wait-for-service exceeded 120s" >&2; fi
  exit "$rc"
}
```

After each work round, a fresh Pi session receives the objective, rubric, Git changes, check result and recent worker activity (last 8,000 characters each for output and activity). It can read files under the goal root, including ignored files. Use a trusted provider and keep sensitive data out of the workspace and logs. The reviewer cannot run shell commands. It can write only inside the goal directory, never `goal.md`, and only while check corrections remain.

Only `goal_verdict` counts. `complete` requires a passing check. `continue` returns evidence to the worker. `fix_verify` requires corrected check files: Pi locks them again without counting a failure and runs the corrected check next round (immediately at startup), at most twice per start or resume. `blocked` pauses the goal for the user. One missing verdict gets one reminder. A second omission or a provider error blocks the goal. The session stores accepted verdicts with their attempt IDs.
