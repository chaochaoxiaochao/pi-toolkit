import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerAgyRules } from "../scripts/agy-rules.mjs";

const home = mkdtempSync(join(tmpdir(), "pi-agy-rules-"));
try {
  const rulesFile = join(home, ".pi", "agent", "AGENTS.md");
  const target = join(home, ".gemini", "config", "rules.json");
  const read = () => JSON.parse(readFileSync(target, "utf8"));

  // No AGY install: leave ~/.gemini untouched.
  assert.equal(registerAgyRules({ home, rulesFile }).status, "no-agy");
  assert.equal(existsSync(join(home, ".gemini")), false);

  // AGY installed, no rules.json yet.
  mkdirSync(join(home, ".gemini", "config"), { recursive: true });
  assert.equal(registerAgyRules({ home, rulesFile }).status, "added");
  assert.deepEqual(read(), { entries: [{ path: rulesFile }] });
  assert.equal(registerAgyRules({ home, rulesFile }).status, "present");

  // Existing user entries and fields are kept; a `~/` form of the same file counts as present.
  writeFileSync(target, JSON.stringify({ inherits: [{ path: "/x.json" }], entries: [{ path: "~/team-rules", exclude: ["old"] }] }));
  assert.equal(registerAgyRules({ home, rulesFile }).status, "added");
  assert.deepEqual(read(), { inherits: [{ path: "/x.json" }], entries: [{ path: "~/team-rules", exclude: ["old"] }, { path: rulesFile }] });
  writeFileSync(target, JSON.stringify({ entries: [{ path: "~/.pi/agent/AGENTS.md" }] }));
  assert.equal(registerAgyRules({ home, rulesFile }).status, "present");

  // Malformed user config is reported, never overwritten.
  writeFileSync(target, "[]");
  assert.throws(() => registerAgyRules({ home, rulesFile }), /JSON object/);
  writeFileSync(target, "{ broken");
  assert.throws(() => registerAgyRules({ home, rulesFile }));
  assert.equal(readFileSync(target, "utf8"), "{ broken");
  console.log("PASS AGY rules.json registration");
} finally {
  rmSync(home, { recursive: true, force: true });
}
