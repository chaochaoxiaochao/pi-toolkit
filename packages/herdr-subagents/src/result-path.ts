import { resolve } from "node:path";

export function resultPathForAttemptId(taskDirectory: string, attemptId: string): string {
	return resolve(taskDirectory, "attempt-results", `${attemptId}.md`);
}
