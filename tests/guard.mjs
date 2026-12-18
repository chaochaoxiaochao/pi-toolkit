import assert from "node:assert/strict";
import registerGuard from "../.pi/extensions/guard.ts";

let onToolCall;
registerGuard({ on(name, handler) { if (name === "tool_call") onToolCall = handler; } });
const cwd = "/repo";
const call = (toolName, input) => onToolCall({ toolName, input }, { cwd });
const blocked = async (toolName, input) => (await call(toolName, input))?.block === true;

for (const path of [".pi/goals/csv.md", "/repo/.pi/goals/csv.md", "tests/acceptance/csv.mjs", "src/a.ts"]) {
	assert.equal(await blocked("write", { path, content: "x" }), false, `write ${path} is allowed`);
}
for (const path of [".pi/extensions/guard.ts", ".pi/hooks/on-stop.sh", "/repo/.pi/goalsx.md", "scripts/check.sh"]) {
	assert.equal(await blocked("write", { path, content: "x" }), true, `write ${path} is blocked`);
}
assert.equal(await blocked("apply_patch", { input: "*** Begin Patch\n*** Update File: .pi/extensions/guard.ts\n*** End Patch" }), true);
assert.equal(await blocked("apply_patch", { input: "*** Begin Patch\n*** Add File: .pi/goals/x.md\n*** End Patch" }), false);

assert.equal(await blocked("bash", { command: "echo x > tests/acceptance/csv.mjs" }), false);
assert.equal(await blocked("bash", { command: "cp /tmp/g.md .pi/goals/csv.md" }), false);
assert.equal(await blocked("bash", { command: "sed -i s/a/b/ .pi/extensions/guard.ts" }), true);
assert.equal(await blocked("bash", { command: "rm scripts/check.sh" }), true);
assert.equal(await blocked("bash", { command: "cat .pi/extensions/guard.ts" }), false, "reading a protected file is allowed");

assert.equal(await blocked("read", { path: ".env" }), true);
assert.equal(await blocked("read", { path: ".env.example" }), false);
assert.equal(await blocked("bash", { command: "npm publish" }), true);
assert.equal(await blocked("bash", { command: "git reset --hard" }), true);

console.log("Guard tests passed");
