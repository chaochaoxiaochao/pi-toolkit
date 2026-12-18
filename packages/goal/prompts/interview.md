# Set up a goal

The user wants a goal for this task:

> {{task}}

Turn it into a goal file the user approves. Do not start the task itself. The goal starts only when the user runs `/goal start <name>`; from then on Pi runs the goal's check every time you stop and sends you back while it fails.

## 1. Read first

Read the code the task touches, the project's `AGENTS.md` and any testing guide near that code. Decide yourself everything the code answers. Look up facts; never ask the user for them.

## 2. Ask the fixed questions

Ask exactly these five questions, in one round, numbered Q1 to Q5. Add no other question. Each question carries your recommended answer, worded so that "yes" accepts it:

```
❓ **Q1 - Objective**: <what the task must achieve, in one paragraph>

➡️ <your recommended answer>
```

1. **Objective.** What the task must achieve, in one paragraph.
2. **Done.** List the acceptance items, one line each, and the check command that tests them. The check is a command that exits 0 only when every item holds, for example a new acceptance test followed by the project's own test command. Draft the acceptance test now and show its assertions; the user answers only whether the items are right. Then the judge rubric: after the check passes, a separate decision model with a fresh context answers yes or no for each rubric item, judging only the changes since the goal started. Every goal has one. Put items a command cannot test there, such as documentation quality or how a page looks; when every item is tested by the check, recommend one item that sums up the objective. Recommend the judge model from these decision models: {{classifiers}}. Say how many failed tries in a row end the run (default 3).
3. **Off limits.** Paths, behaviour or commands the run must not touch beyond what `AGENTS.md` already forbids.
4. **Publishing.** Whether the run may publish or release. Recommend `allowed` unless the project forbids it.
5. **Report.** What the final report must contain. Recommend: commits, commands run with their exit codes, unfinished parts, and assumptions made.

Wait for the answers. For each answer that is not a plain yes, revise and ask only that question again. Stop when all five are settled.

## 3. Write the goal

Pick a short name: lowercase letters, digits and hyphens. Write the acceptance test, then `{{dir}}/<name>.md`:

```markdown
---
check: <the check command, run with bash from the project root>
publish: allowed | forbidden
protect:
  - <each acceptance test file the check runs>
judge: |
  <rubric, one item per line>
judge_model: <provider/model, one of the decision models listed in Q2>
max_failures: 3          # only when the user wants another number
pass_probability: 0.9    # only when the user wants another judge threshold
---
## Objective
<Q1>

## Done
<Q2: the acceptance items; the rubric lives in `judge` above>

## Off limits
<Q3>

## Report
<Q5>
```

The goal file and every path under `protect` are locked while the goal runs, so the run cannot weaken its own check or rubric. The judge compares against the commit the goal starts from, so the project must be a Git repository.

Run the check once. It must fail now; if it passes, it does not test the task, so fix the test. Show the failing output.

## 4. Hand over

Tell the user, in a few lines, what the goal will do and that `/goal start <name>` starts it. Suggest committing the goal file and the acceptance test first, so the run starts from a clean tree.
