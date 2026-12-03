import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	canonicalExtensionId,
	discoverParentResourceCatalog,
	findNearestPackageIdentity,
	resolveParentLoadout,
	resourceIdFromPath,
	validateResourceSelector,
} from "../src/parent-resources.ts";

const root = mkdtempSync(join(tmpdir(), "herdr-parent-resources-"));
try {
	const toolkit = join(root, "toolkit");
	const nested = join(toolkit, "packages", "child");
	const extension = join(nested, "extensions", "child.ts");
	const disabledExtension = join(nested, "extensions", "disabled.ts");
	const skillsDirectory = join(nested, "skills");
	const skillFile = join(skillsDirectory, "inspect", "SKILL.md");
	const prompt = join(nested, "prompts", "review.md");
	const theme = join(nested, "themes", "night.json");
	for (const path of [extension, disabledExtension, skillFile, prompt, theme]) {
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, path.endsWith("package.json") ? "{}" : "fixture");
	}
	writeFileSync(join(toolkit, "package.json"), JSON.stringify({ name: "@example/toolkit", version: "1.0.0" }));
	writeFileSync(join(nested, "package.json"), JSON.stringify({ name: "@example/child", version: "2.3.4" }));

	assert.deepEqual(findNearestPackageIdentity(extension, toolkit), { name: "@example/child", version: "2.3.4", root: nested });
	assert.equal(resourceIdFromPath(extension), "child");
	assert.equal(canonicalExtensionId("@example/child", "child"), "@example/child:child");
	assert.equal(canonicalExtensionId(undefined, "rtk"), "rtk");
	for (const selector of ["npm:@example/child", "git:github.com/example/child", "git+https://example.test/child.git", "git@example.test:child.git", "https://example.test/child", "file:/tmp/child.ts", "./child.ts", "folder/child.ts", "/tmp/child.ts", "@example/child@2.3.4"]) {
		assert.ok(validateResourceSelector(selector, "extensions"), selector);
	}
	assert.equal(validateResourceSelector("@example/child:child", "extensions"), undefined);

	const metadata = { source: "npm:@example/toolkit", scope: "user", origin: "package", packageRoot: toolkit };
	const resource = (path, enabled = true) => ({ path, enabled, metadata });
	let resolveCalls = 0;
	const catalog = await discoverParentResourceCatalog({ cwd: root, agentDir: join(root, "agent"), projectTrusted: false }, {
		async resolve(options) {
			resolveCalls += 1;
			assert.equal(options.projectTrusted, false);
			return {
				extensions: [resource(extension), resource(disabledExtension, false)],
				skills: [resource(skillsDirectory)],
				prompts: [resource(prompt)],
				themes: [resource(theme)],
				installFailures: [],
			};
		},
		loadSkills(_options, paths) {
			return paths.includes(skillsDirectory) ? [{ name: "inspect", filePath: skillFile }] : [];
		},
	});
	assert.equal(resolveCalls, 1);
	assert.deepEqual(catalog.packages.map(({ name, version, root: packageRoot }) => ({ name, version, root: packageRoot })), [
		{ name: "@example/child", version: "2.3.4", root: nested },
	]);
	assert.equal(catalog.extensions[0].canonicalId, "@example/child:child");
	assert.equal(catalog.skills[0].id, "inspect");

	const manifestlessRoot = join(root, "manifestless-extension");
	const manifestlessExtension = join(manifestlessRoot, "standalone.ts");
	mkdirSync(manifestlessRoot);
	writeFileSync(manifestlessExtension, "fixture");
	const manifestlessCatalog = await discoverParentResourceCatalog({ cwd: root, projectTrusted: true }, {
		resolve: async () => ({
			extensions: [{
				path: manifestlessExtension,
				enabled: true,
				metadata: { source: manifestlessRoot, scope: "user", origin: "package", packageRoot: manifestlessRoot },
			}],
			skills: [], prompts: [], themes: [], installFailures: [],
		}),
		loadSkills: () => [],
	});
	assert.deepEqual(manifestlessCatalog.packages, []);
	assert.equal(manifestlessCatalog.extensions[0].canonicalId, "standalone");
	assert.equal(manifestlessCatalog.extensions[0].package, undefined);

	const loadout = resolveParentLoadout(catalog, {
		packages: ["@example/child"],
		extensions: ["@example/child:child"],
		skills: ["inspect"],
	}, false);
	assert.equal(loadout.projectTrusted, false);
	assert.deepEqual(loadout.packages.map(({ name, version }) => ({ name, version })), [{ name: "@example/child", version: "2.3.4" }]);
	assert.deepEqual(loadout.extensions.map(({ path }) => path), [extension]);
	assert.deepEqual(loadout.skills.map(({ path }) => path), [skillFile]);
	assert.deepEqual(loadout.prompts.map(({ path }) => path), [prompt]);
	assert.deepEqual(loadout.themes.map(({ path }) => path), [theme]);
	assert.ok(loadout.extensions.every(({ path }) => path !== disabledExtension));
	assert.throws(() => resolveParentLoadout(catalog, { packages: [], extensions: ["@example/child:disabled"], skills: [] }, true), /disabled/);
	assert.throws(() => resolveParentLoadout(catalog, { packages: [], extensions: ["child"], skills: [] }, true), /Unknown parent Extension/);
	assert.throws(() => resolveParentLoadout(catalog, { packages: ["missing"], extensions: [], skills: [] }, true), /Unknown parent Package/);
	assert.throws(() => resolveParentLoadout(catalog, { packages: [], extensions: [], skills: ["missing"] }, true), /Unknown parent Skill/);

	const ambiguous = { ...catalog, extensions: [...catalog.extensions, { ...catalog.extensions[0], path: join(root, "other", "child.ts") }] };
	assert.throws(() => resolveParentLoadout(ambiguous, { packages: [], extensions: ["@example/child:child"], skills: [] }, true), /ambiguous/);
	const duplicatePackage = { ...catalog, packages: [...catalog.packages, { ...catalog.packages[0], root: join(root, "duplicate-child") }] };
	assert.throws(() => resolveParentLoadout(duplicatePackage, { packages: ["@example/child"], extensions: [], skills: [] }, true), /ambiguous/);
	const failedPackage = {
		...catalog,
		installFailures: [{ source: "npm:@example/child@9.9.9", scope: "user", packageName: "@example/child", message: "Configured parent Package did not resolve without installation." }],
	};
	assert.throws(() => resolveParentLoadout(failedPackage, { packages: ["@example/child"], extensions: [], skills: [] }, true), /unavailable/);
	assert.throws(() => resolveParentLoadout(failedPackage, { packages: [], extensions: ["@example/child:child"], skills: [] }, true), /unavailable/);
	console.log("PASS parent catalog uses nested identities, strict names, exact effective Skills, and whole-package resource expansion");
} finally {
	rmSync(root, { recursive: true, force: true });
}
