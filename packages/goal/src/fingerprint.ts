import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

// A directory hashes its file names and contents, so adding, removing or changing a file inside changes it.
export function fingerprint(cwd: string, path: string): string {
	try {
		const full = resolve(cwd, path);
		if (!statSync(full).isDirectory()) return createHash("sha256").update(readFileSync(full)).digest("hex");
		const hash = createHash("sha256");
		const add = (dir: string, rel: string) => {
			for (const entry of readdirSync(dir).sort()) {
				const file = join(dir, entry);
				if (statSync(file).isDirectory()) add(file, `${rel}${entry}/`);
				else hash.update(`${rel}${entry}\0`).update(readFileSync(file)).update("\0");
			}
		};
		add(full, "");
		return hash.digest("hex");
	} catch {
		return "missing";
	}
}
