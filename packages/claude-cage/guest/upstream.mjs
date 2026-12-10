// Reads the pi-claude-code pin in upstream.json. Patches are applied in order on
// top of the pinned revision; their content is part of the installed version so
// the host notices a patch change.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REVISION = /^[0-9a-f]{40}$/;
const PATCH_FILE = /^patches\/[A-Za-z0-9][A-Za-z0-9._-]*\.patch$/;

export function readPin(directory) {
	const pin = JSON.parse(readFileSync(join(directory, "upstream.json"), "utf8"));
	if (!REVISION.test(pin.revision ?? "")) throw new Error("upstream.json has no valid pinned revision");
	const patches = pin.patches ?? [];
	if (!Array.isArray(patches) || !patches.every((patch) => PATCH_FILE.test(patch?.file ?? ""))) {
		throw new Error("upstream.json lists an invalid patch file");
	}
	return { ...pin, patches };
}

export function upstreamVersion(directory) {
	const { revision, patches } = readPin(directory);
	if (patches.length === 0) return revision;
	const hash = createHash("sha256");
	for (const { file } of patches) hash.update(readFileSync(join(directory, file)));
	return `${revision}+${hash.digest("hex").slice(0, 12)}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [command, directory] = process.argv.slice(2);
	if (command === "revision") console.log(readPin(directory).revision);
	else if (command === "patches") for (const { file } of readPin(directory).patches) console.log(file);
	else if (command === "version") console.log(upstreamVersion(directory));
	else {
		console.error("Usage: upstream.mjs revision|patches|version DIRECTORY");
		process.exit(2);
	}
}
