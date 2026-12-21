import assert from "node:assert/strict";
import { parseGoalFile } from "../src/goal-file.ts";

const valid = `---
check: node tests/acceptance/x.mjs && npm test
publish: forbidden
protect:
  - tests/acceptance/x.mjs
judge: |
  - README has examples.
  - No stale versions.
judge_model: test/judge-1
---
## Objective
Make x work.

## Done
- x returns 1

## Off limits
Do not touch y.

## Report
Commits and exit codes.
`;

const goal = parseGoalFile(valid);
assert.equal(goal.check, "node tests/acceptance/x.mjs && npm test");
assert.equal(goal.publish, "forbidden");
assert.deepEqual(goal.protect, ["tests/acceptance/x.mjs"]);
assert.match(goal.body, /^## Objective\nMake x work\./);
assert.equal(goal.judge, "- README has examples.\n- No stale versions.");
assert.equal(goal.judgeModel, "test/judge-1");
assert.equal(goal.judgeThinking, undefined, "judge_thinking is optional");
assert.equal(parseGoalFile(valid.replace("judge_model: test/judge-1", "judge_model: test/judge-1\njudge_thinking: high")).judgeThinking, "high");
assert.equal(goal.maxFailures, 3, "max_failures defaults to 3");
assert.equal(parseGoalFile(valid.replace("publish: forbidden\n", "publish: forbidden\nmax_failures: 5\n")).maxFailures, 5);

assert.deepEqual(parseGoalFile(valid.replace(/protect:\n  - tests\/acceptance\/x\.mjs\n/, "")).protect, [], "protect is optional");
assert.deepEqual(goal.repos, ["."], "repos defaults to the goal root");
assert.deepEqual(parseGoalFile(valid.replace("publish: forbidden\n", "publish: forbidden\nrepos:\n  - .\n  - services/api\n")).repos, [".", "services/api"]);
assert.equal(parseGoalFile(valid.replace("## Off limits", "## off LIMITS")).publish, "forbidden", "section titles ignore case");

const problems = (text) => {
	try {
		parseGoalFile(text);
	} catch (error) {
		return error.message;
	}
	assert.fail("expected the goal file to be rejected");
};

assert.match(problems(valid.replace(/check: .*\n/, "")), /`check` must be a non-empty command/);
assert.match(problems(valid.replace("publish: forbidden", "publish: maybe")), /`publish` must be `allowed` or `forbidden`/);
assert.match(problems(valid.replace("  - tests/acceptance/x.mjs", "  - 3")), /`protect` must be a list of paths/);
for (const bad of ["[]", "[/abs/repo]", "api", "[\"\"]"]) {
	assert.match(problems(valid.replace("publish: forbidden", `publish: forbidden\nrepos: ${bad}`)), /`repos` must be a non-empty list of paths relative to the goal root/);
}
assert.match(problems(valid.replace("Do not touch y.\n", "")), /`## Off limits` is missing or empty/);
assert.match(problems(valid.replace("## Report\nCommits and exit codes.\n", "")), /`## Report` is missing or empty/);
assert.match(problems(valid.replace(/judge: \|\n(  .*\n)+/, "")), /`judge` must list at least one rubric item/, "the judge is required");
assert.match(problems(valid.replace(/judge: \|\n(  .*\n)+/, "judge: \"  - \"\n")), /`judge` must list at least one rubric item/);
assert.match(problems(valid.replace("judge_model: test/judge-1\n", "")), /`judge_model` must be `provider\/model` of a tool-capable chat model/, "the judge model is required");
assert.match(problems(valid.replace("judge_model: test/judge-1", "judge_model: judge-1")), /`judge_model` must be `provider\/model`/);
for (const bad of ["huge", "HIGH", "1"]) {
	assert.match(problems(valid.replace("judge_model: test/judge-1", `judge_model: test/judge-1\njudge_thinking: ${bad}`)), /`judge_thinking` must be one of: off, minimal, low, medium, high, xhigh, max/);
}
for (const bad of ["0", "2.5", "three"]) {
	assert.match(problems(valid.replace("publish: forbidden", `publish: forbidden\nmax_failures: ${bad}`)), /`max_failures` must be a positive integer/);
}
assert.match(problems("no frontmatter at all"), /`check`.*`publish`.*`judge`.*`judge_model`.*`## Objective`.*`## Report`/, "every problem is listed at once");
assert.match(problems("---\ncheck: [unclosed\n---\n"), /frontmatter is not valid YAML/);

console.log("Goal file tests passed");
