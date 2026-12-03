#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const core = join(root, "common", "toolkit-core");
const coreManifest = JSON.parse(readFileSync(join(core, "package.json"), "utf8"));
const coreVersion = coreManifest.version;

function packageFiles(source) {
	const [packed] = JSON.parse(execFileSync("npm", [
		"pack", source, "--ignore-scripts", "--dry-run", "--json",
	], { cwd: root, encoding: "utf8" }));
	return packed.files.map((file) => file.path);
}

function copyPackage(source, destination) {
	for (const path of packageFiles(source)) {
		if (path.split("/").includes("node_modules")) continue;
		const from = join(source, path);
		const to = join(destination, path);
		mkdirSync(dirname(to), { recursive: true });
		cpSync(from, to, { recursive: true, dereference: false });
	}
}

export function stagePackage(source, stagingRoot) {
	const resolvedSource = resolve(root, source);
	const stagedPackage = join(stagingRoot, "package");
	mkdirSync(stagedPackage, { recursive: true });
	copyPackage(resolvedSource, stagedPackage);
	const manifest = JSON.parse(readFileSync(join(stagedPackage, "package.json"), "utf8"));
	const dependency = manifest.dependencies?.["@maxiaochao/pi-toolkit-core"];
	const bundled = manifest.bundledDependencies ?? manifest.bundleDependencies ?? [];
	if (dependency === undefined && !bundled.includes("@maxiaochao/pi-toolkit-core")) return stagedPackage;
	if (dependency !== coreVersion || !bundled.includes("@maxiaochao/pi-toolkit-core")) {
		throw new Error(`${relative(root, resolvedSource) || "."} must depend on and bundle @maxiaochao/pi-toolkit-core@${coreVersion}`);
	}
	copyPackage(core, join(stagedPackage, "node_modules", "@maxiaochao", "pi-toolkit-core"));
	return stagedPackage;
}

function main() {
	const [source = ".", ...args] = process.argv.slice(2);
	const stagingRoot = mkdtempSync(join(tmpdir(), "pi-toolkit-pack-"));
	try {
		const stagedPackage = stagePackage(resolve(process.cwd(), source), stagingRoot);
		const output = execFileSync("npm", ["pack", stagedPackage, "--ignore-scripts", ...args], {
			cwd: process.cwd(),
			encoding: "utf8",
			stdio: ["ignore", "pipe", "inherit"],
		});
		process.stdout.write(output);
	} finally {
		rmSync(stagingRoot, { recursive: true, force: true });
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		main();
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
