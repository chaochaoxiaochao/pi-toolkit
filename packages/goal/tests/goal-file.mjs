import assert from "node:assert/strict";
import { parseGoalFile } from "../src/goal-file.ts";

const valid = `---
check: node tests/acceptance/x.mjs && npm test
publish: forbidden
protect:
  - tests/acceptance/x.mjs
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

assert.deepEqual(parseGoalFile(valid.replace(/protect:\n  - tests\/acceptance\/x\.mjs\n/, "")).protect, [], "protect is optional");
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
assert.match(problems(valid.replace("Do not touch y.\n", "")), /`## Off limits` is missing or empty/);
assert.match(problems(valid.replace("## Report\nCommits and exit codes.\n", "")), /`## Report` is missing or empty/);
assert.match(problems("no frontmatter at all"), /`check`.*`publish`.*`## Objective`.*`## Report`/, "every problem is listed at once");
assert.match(problems("---\ncheck: [unclosed\n---\n"), /frontmatter is not valid YAML/);

console.log("Goal file tests passed");
