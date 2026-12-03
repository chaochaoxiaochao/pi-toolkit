import assert from "node:assert/strict";
import { SESSION_JOBS_PROTOCOL_VERSION } from "../src/session-jobs/index.ts";

assert.equal(SESSION_JOBS_PROTOCOL_VERSION, 1);
console.log("PASS toolkit core package");
