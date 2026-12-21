import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stagePackage } from "../scripts/pack-package.mjs";

const root = resolve(import.meta.dirname, "..");
const temporary = mkdtempSync(join(tmpdir(), "pi-toolkit-core-pack-"));
const coreVersion = JSON.parse(readFileSync(join(root, "common", "toolkit-core", "package.json"), "utf8")).version;
const targets = [
	{ name: "goal", source: "packages/goal", packageName: "pi-goal", extension: "extensions/goal.ts" },
	{ name: "root", source: ".", packageName: "pi-toolkit", extension: "packages/background-tasks/extensions/background-tasks.ts" },
	{ name: "background", source: "packages/background-tasks", packageName: "pi-background-tasks", extension: "extensions/background-tasks.ts" },
	{ name: "herdr", source: "packages/herdr-subagents", packageName: "pi-herdr-subagents", extension: "extensions/herdr-subagents.ts" },
];

try {
	const sourceFixture = join(temporary, "source-fixture");
	mkdirSync(join(sourceFixture, "packages", "child", "node_modules", "stale"), { recursive: true });
	writeFileSync(join(sourceFixture, "package.json"), JSON.stringify({ name: "staging-fixture", version: "1.0.0", files: ["packages"] }));
	writeFileSync(join(sourceFixture, "packages", "child", "node_modules", "stale", "index.js"), "throw new Error('stale nested dependency was packed');\n");
	const stagedFixture = stagePackage(sourceFixture, join(temporary, "staged-fixture"));
	assert.equal(existsSync(join(stagedFixture, "packages", "child", "node_modules", "stale", "index.js")), false, "staging must exclude nested package node_modules");

	for (const target of targets) {
		const destination = join(temporary, target.name);
		mkdirSync(destination);
		const [packed] = JSON.parse(execFileSync(process.execPath, [
			join(root, "scripts", "pack-package.mjs"), target.source, "--json", "--pack-destination", destination,
		], { cwd: root, encoding: "utf8" }));
		const coreFiles = packed.files.filter(({ path }) => path.startsWith("node_modules/@maxiaochao/pi-toolkit-core/"));
		assert.ok(coreFiles.length >= 4, `${target.name} must bundle the complete Core package`);
		if (target.name === "root") {
			assert.equal(packed.files.some(({ path }) => /^packages\/[^/]+\/node_modules\//.test(path)), false, "root tarball must not contain nested child dependency copies");
		}

		let packageRoot;
		if (target.name === "root") {
			const extracted = join(temporary, "extracted-root");
			mkdirSync(extracted);
			execFileSync("tar", ["-xzf", join(destination, packed.filename), "-C", extracted]);
			packageRoot = join(extracted, "package");
		} else {
			const install = join(temporary, `install-${target.name}`);
			const cache = join(temporary, `cache-${target.name}`);
			mkdirSync(install);
			execFileSync("npm", ["init", "-y"], { cwd: install, stdio: "ignore" });
			execFileSync("npm", [
				"install", "--ignore-scripts", "--offline", "--legacy-peer-deps", join(destination, packed.filename),
			], { cwd: install, stdio: "ignore", env: { ...process.env, npm_config_cache: cache } });
			packageRoot = join(install, "node_modules", "@maxiaochao", target.packageName);
		}

		const installedCore = join(packageRoot, "node_modules", "@maxiaochao", "pi-toolkit-core", "src", "session-jobs", "index.ts");
		assert.equal(existsSync(installedCore), true, `${target.name} must resolve the bundled Core dependency`);
		assert.ok(existsSync(join(dirname(installedCore), "../agent-report/index.ts")));
		const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
		assert.equal(manifest.dependencies["@maxiaochao/pi-toolkit-core"], coreVersion);
		const env = target.name === "background"
			? { ...process.env, HERDR_ENV: "0", HERDR_WORKSPACE_ID: "" }
			: { ...process.env, HERDR_ENV: "1", HERDR_WORKSPACE_ID: "bundled-core-test", PI_HERDR_SUBAGENTS_CHILD: "0" };
		const extensionArgs = target.name === "root"
			? ["-e", join(packageRoot, "packages/background-tasks/extensions/background-tasks.ts"), "-e", join(packageRoot, "packages/herdr-subagents/extensions/herdr-subagents.ts")]
			: ["-e", join(packageRoot, target.extension)];
		execFileSync(process.env.PI_TEST_BINARY ?? "pi", ["-ne", "-ns", "--no-session", ...extensionArgs], {
			cwd: packageRoot,
			timeout: 30_000,
			stdio: ["ignore", "pipe", "pipe"],
			env,
		});
	}
	console.log("Bundled Core tarball tests passed");
} finally {
	rmSync(temporary, { recursive: true, force: true });
}
