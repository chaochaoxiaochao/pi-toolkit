import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSubagentConfiguration } from "../src/config.ts";
import { childPiArgs } from "../src/live-agent.ts";
import { executeHerdrSubagentsControl, listText } from "../src/tool.ts";

const root = mkdtempSync(join(tmpdir(), "herdr-resource-config-"));
const agents = join(root, "agents");
const paths = {
	globalConfig: join(root, "global.json"),
	projectConfig: join(root, "project.json"),
	globalAgents: join(root, "global-agents"),
	projectAgents: join(root, "project-agents"),
};
const write = (path, value) => writeFileSync(path, JSON.stringify(value));
const load = () => loadSubagentConfiguration(root, agents, undefined, paths);
const persona = (configuration, name = "plain") => configuration.personas.find((entry) => entry.name === name);
try {
	mkdirSync(agents);
	for (const name of ["plain", "pinned", "cleared"]) {
		writeFileSync(join(agents, `${name}.md`), `---\nname: ${name}\ndescription: Configuration fixture\naccess: read\ntools: read, codemode\n---\nReview the fixture.\n`);
	}
	writeFileSync(join(agents, "legacy.md"), "---\nname: legacy\ndescription: Legacy fixture\nskills: old-skill\n---\nLegacy.\n");
	let configuration = load();
	assert.deepEqual(persona(configuration).packages, []);
	assert.deepEqual(persona(configuration).extensions, []);
	assert.deepEqual(persona(configuration).skills, []);
	assert.equal(persona(configuration).packagesSource, "none");
	assert.ok(configuration.diagnostics.some((entry) => /frontmatter skills and extensions are no longer supported/.test(entry)));
	assert.equal(persona(configuration, "legacy"), undefined);
	mkdirSync(paths.projectAgents, { recursive: true });
	const invalidProjectPersona = join(paths.projectAgents, "plain.md");
	writeFileSync(invalidProjectPersona, "---\nname: plain\ndescription: Invalid project override\nskills: old-skill\n---\nLegacy.\n");
	configuration = load();
	assert.equal(persona(configuration), undefined, "an invalid higher-precedence Persona must not fall back to the package definition");
	rmSync(invalidProjectPersona);

	write(paths.globalConfig, { personas: {
		plain: { packages: [" @example/provider "], extensions: ["@example/editor:editor"], skills: ["web-browser"] },
		pinned: { packages: ["@example/global"], extensions: ["rtk"], skills: ["code-review"] },
	} });
	configuration = load();
	assert.deepEqual(persona(configuration).packages, ["@example/provider"]);
	assert.deepEqual(persona(configuration).extensions, ["@example/editor:editor"]);
	assert.deepEqual(persona(configuration).skills, ["web-browser"]);
	assert.equal(persona(configuration).packagesSource, "global persona");

	write(paths.projectConfig, { personas: {
		plain: { packages: [], skills: ["project-skill"] },
		pinned: { extensions: [] },
	} });
	configuration = load();
	assert.deepEqual(persona(configuration).packages, []);
	assert.equal(persona(configuration).packagesSource, "project persona");
	assert.deepEqual(persona(configuration).extensions, ["@example/editor:editor"]);
	assert.equal(persona(configuration).extensionsSource, "global persona");
	assert.deepEqual(persona(configuration).skills, ["project-skill"]);
	assert.deepEqual(persona(configuration, "pinned").packages, ["@example/global"]);
	assert.deepEqual(persona(configuration, "pinned").extensions, []);
	console.log("PASS resource fields resolve independently and explicit [] clears only its lower-precedence field");

	for (const invalid of ["npm:@example/pkg", "git:example/pkg", "https://example.test/pkg", "./extension.ts", "/tmp/extension.ts", "@example/pkg@1.0.0"]) {
		write(paths.projectConfig, { personas: { plain: { extensions: [invalid] } } });
		configuration = load();
		assert.equal(persona(configuration), undefined, invalid);
		assert.ok(configuration.diagnostics.some((entry) => entry.includes(`'${invalid}'`)), invalid);
		assert.ok(configuration.diagnostics.some((entry) => /Persona 'plain' is unavailable/.test(entry)), invalid);
	}
	write(paths.projectConfig, { personas: { plain: { skills: "invalid" } } });
	configuration = load();
	assert.equal(persona(configuration), undefined);
	assert.equal(configuration.settings.personas.plain, undefined);
	assert.ok(configuration.diagnostics.includes("project persona 'plain' skills must be an array of non-empty strings"));
	assert.ok(configuration.diagnostics.some((entry) => /effective skills configuration is invalid/.test(entry)));
	console.log("PASS invalid project resource values disable the Persona instead of falling back to global values");

	writeFileSync(paths.projectConfig, "{ invalid json");
	configuration = load();
	assert.equal(persona(configuration), undefined);
	assert.deepEqual(configuration.settings.personas, {});
	assert.ok(configuration.diagnostics.some((entry) => entry.startsWith("project configuration")));
	write(paths.projectConfig, { personas: "invalid" });
	configuration = load();
	assert.equal(persona(configuration), undefined);
	assert.ok(configuration.diagnostics.includes("project personas must be an object"));
	console.log("PASS malformed project resource configuration disables Personas instead of using global resource lists");

	write(paths.projectConfig, { defaultExtensions: ["npm:@example/legacy"], personas: { plain: { extensions: [] } } });
	configuration = load();
	assert.deepEqual(persona(configuration).extensions, []);
	assert.ok(configuration.diagnostics.includes("project defaultExtensions is no longer supported; configure packages, extensions, and skills per Persona"));
	assert.equal(configuration.settings.defaultExtensions, undefined);
	console.log("PASS removed defaultExtensions is diagnosed and never supplies a fallback");

	write(paths.projectConfig, { personas: { plain: { packages: ["@example/provider"], extensions: ["rtk"], skills: ["web-browser"] } } });
	configuration = load();
	const response = await executeHerdrSubagentsControl({ action: "list" }, undefined, undefined, { cwd: root }, { agentsDirectory: agents, configurationPaths: paths });
	assert.deepEqual(response.details.agents.find(({ name }) => name === "plain").packages, ["@example/provider"]);
	assert.equal(response.details.settings.defaultExtensions, undefined);
	const expectedListing = [
		"Available Herdr Subagents personas:",
		"- cleared: Configuration fixture",
		"- pinned: Configuration fixture",
		"- plain: Configuration fixture",
	].join("\n");
	assert.equal(response.content[0].text, `${expectedListing}\n\nPersona diagnostics:\n- ${configuration.diagnostics[0]}`);
	assert.equal(listText({ ...configuration, diagnostics: [], personas: [] }), "Available Herdr Subagents personas:\n- (none)");

	const args = childPiArgs({
		id: "child",
		name: "child",
		sessionFile: join(root, "session.jsonl"),
		projectTrusted: false,
		tools: ["read", "edit", "codemode"],
		extensions: ["/parent/editor.ts"],
		skills: ["/parent/web-browser/SKILL.md"],
		promptTemplates: ["/parent/review.md"],
		themes: ["/parent/night.json"],
	}, join(root, "system.md"));
	for (const flag of ["--no-approve", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-mcp", "--no-builtin-tools"]) assert.ok(args.includes(flag), flag);
	assert.ok(args.includes("builtin:codemode"));
	assert.equal(args[args.indexOf("/parent/editor.ts") - 1], "--extension");
	assert.equal(args[args.indexOf("/parent/web-browser/SKILL.md") - 1], "--skill");
	assert.equal(args[args.indexOf("/parent/review.md") - 1], "--prompt-template");
	assert.equal(args[args.indexOf("/parent/night.json") - 1], "--theme");
	assert.deepEqual(args[args.indexOf("--tools") + 1].split(","), ["+read", "+edit", "+codemode"]);
	assert.ok(!args.includes("apply_patch"));
	assert.ok(args[args.indexOf("--exclude-tools") + 1].split(",").includes("write"));
	const noCodemode = childPiArgs({ id: "plain", sessionFile: join(root, "plain.jsonl"), tools: ["read"] }, join(root, "system.md"));
	assert.ok(!noCodemode.includes("builtin:codemode"));
	assert.ok(noCodemode[noCodemode.indexOf("--exclude-tools") + 1].split(",").includes("codemode"));
	console.log("PASS child arguments isolate automatic resources, separate built-in and Extension tools, and propagate trust");
} finally {
	rmSync(root, { recursive: true, force: true });
}
