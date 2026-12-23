# Set up a goal

The user wants a goal for this task:

> {{task}}

Turn it into a goal file the user approves. Do not start the task itself. The goal starts only when the user runs `/goal start <name>`; from then on Pi runs the goal's check every time you stop and sends you back while it fails.

## 1. Read first

Read the code the task touches, the project's `AGENTS.md` and any testing guide near that code. Decide yourself everything the code answers. Look up facts; never ask the user for them.

The goal root is the directory Pi runs in. Find the Git repositories the task changes; they become `repos`. Pi collects Git evidence only for listed repositories. Include nested and ignored repositories explicitly. List `.` too when the root is itself a repository the task changes. Inside a listed repository, new files count unless Git ignores them.

## 2. Ask the fixed questions

Ask exactly these five questions, in one round, numbered Q1 to Q5. Add no other question. Each question carries your recommended answer, worded so that "yes" accepts it:

```
❓ **Q1 - Objective**: <what the task must achieve, in one paragraph>

➡️ <your recommended answer>
```

1. **Objective.** What the task must achieve, in one paragraph. End your recommended answer with a time target for the run, such as "Aim for about 60 minutes": use the user's figure if they gave one, otherwise your own estimate. It is guidance, not an acceptance item: never put it in the check or the judge rubric.
2. **Done.** List the acceptance items, one line each, and the check command that tests them. The check is a command that exits 0 only when every item holds, for example a new acceptance test followed by the project's own test command. Pi runs it with bash from the goal root; it must `cd` into a repository itself when the project's commands need that. State the `repos` you found. Draft the acceptance test now and show its assertions; the user answers only whether the items are right. Then the judge rubric: put items a command cannot test there, such as documentation quality; when every item is tested by the check, recommend one item that sums up the objective. Recommend a model with tool support from these reviewers: {{judges}}, and its thinking level ({{thinking}}). Explain that an independent evaluator reviews completed checks and timeouts and may correct defective check files, not the criteria. It may read files under the goal root. Say how many failed tries in a row end the run (default 3).

   Also name the quick commands, such as unit tests and lint, that the worker runs while it works. Pi runs the full check each time the worker stops, so the worker does not run it.

   Pi imposes no overall deadline. When writing `check.sh`, set a justified timeout for each step that can hang, using the project's tools. Show these budgets with the check. On timeout print the step, budget and last progress to stderr and exit 124 from the top-level script. Reserve 124 for timeouts; propagate other failures separately. Never replace a performance requirement with a longer harness timeout.
3. **Off limits.** Paths, behaviour or commands the run must not touch beyond what `AGENTS.md` already forbids.
4. **Publishing.** Whether the run may publish or release. Recommend `allowed` unless the project forbids it.
5. **Report.** What the final report must contain. Recommend: commits, the quick commands run with their exit codes, unfinished parts, and assumptions made. Do not ask for results that only the full check produces: the report is written before Pi runs it.

Wait for the answers. For each answer that is not a plain yes, revise and ask only that question again. Stop when all five are settled.

## 3. Write the goal

Pick a short name: lowercase letters, digits and hyphens. Each goal gets its own directory, `{{dir}}/<name>/`. Write the acceptance test there, for example `{{dir}}/<name>/check.sh`, then `{{dir}}/<name>/goal.md`:

```markdown
---
check: bash "$GOAL_DIR/check.sh"
publish: allowed | forbidden
repos:                   # only when it is not just the goal root
  - <each repository the task changes, relative to the goal root>
protect:                 # only for files outside the goal directory
  - <another file the check depends on>
judge: |
  <rubric, one item per line>
judge_model: <provider/model selected in Q2>
judge_thinking: <off|minimal|low|medium|high|xhigh|max>   # only when Q2 chose a level
max_failures: 3          # only when the user wants another number
---
## Objective
<Q1>

## Done
<Q2: the acceptance items and the quick commands; the rubric lives in `judge` above>

## Off limits
<Q3>

## Report
<Q5>
```

The whole goal directory and every path under `protect` are locked while the goal runs, so the run cannot weaken its own check or rubric. The judge compares each listed repository against the commit it was at when the goal starts, so each must be a Git repository with a commit. If Git ignores `{{dir}}/`, change `.gitignore` so it can be committed: Git cannot re-include a path inside an ignored directory, so ignore the directory's contents (`{{configDir}}/*`) rather than the directory (`{{configDir}}/`), then add `!{{dir}}/`.

Pi sets `GOAL_DIR` to a fresh copy for every check. Use `$GOAL_DIR` or the script's own directory for sibling files, not a hard-coded path into `{{dir}}`. The working directory is the project root. Keep the goal directory free of symlinks and special files.

Before starting, test the draft once from a disposable copy of the goal directory with `GOAL_DIR` set to that copy. It must fail now; if it passes, it does not test the task, so fix the test. A timeout alone does not demonstrate the expected failure. Show the failing output.

## 4. Hand over

Tell the user, in a few lines, what the goal will do and that `/goal start <name>` starts it. Suggest committing the goal directory first, so the run starts from a clean tree.
