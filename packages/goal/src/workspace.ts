import { cpSync, lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fingerprint } from "./fingerprint.ts";

export interface CheckSource {
	dir: string;
	hash: string;
}

// Only remove paths allocated by this process, never paths restored from session entries.
export function copyGoal(cwd: string, source: CheckSource, purpose: "debug" | "run"): string {
	const copy = mkdtempSync(join(tmpdir(), `pi-goal-${purpose}-`));
	try {
		cpSync(resolve(cwd, source.dir), copy, {
			recursive: true,
			filter(path) {
				const stat = lstatSync(path);
				if (!stat.isDirectory() && !stat.isFile()) throw new Error(`Only regular files and directories can be copied: ${path}`);
				return true;
			},
		});
		if (source.hash === "missing" || fingerprint(copy, ".") !== source.hash) throw new Error(`Copy does not match locked ${source.dir}`);
		return copy;
	} catch (error) {
		rmSync(copy, { recursive: true, force: true });
		throw error;
	}
}
