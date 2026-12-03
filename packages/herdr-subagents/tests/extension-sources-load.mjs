import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { childPiArgs } from "../src/live-agent.ts";
import { loadSubagentConfiguration } from "../src/config.ts";
import { discoverParentResourceCatalog, resolveParentLoadout } from "../src/parent-resources.ts";

// Exercise the installed Pi package manager and child CLI without provider calls
// or network installation. The parent declares an existing local package plus one
// deliberately missing npm source; discovery must skip the latter.
const root = mkdtempSync(join(tmpdir(), "pi-herdr-parent-resources-"));
try {
	const agentDir = join(root, "agent");
	const packageDirectory = join(root, "installed-package");
	mkdirSync(join(agentDir, "extensions"), { recursive: true });
	mkdirSync(join(packageDirectory, "skills", "package-skill"), { recursive: true });
	mkdirSync(join(packageDirectory, "prompts"), { recursive: true });
	mkdirSync(join(packageDirectory, "themes"), { recursive: true });
	writeFileSync(join(packageDirectory, "package.json"), JSON.stringify({
		name: "parent-resource-fixture",
		version: "1.2.3",
		pi: { extensions: ["extension.ts"], skills: ["skills"], prompts: ["prompts"], themes: ["themes"] },
	}));
	writeFileSync(join(packageDirectory, "extension.ts"), `export default function (pi) {
		pi.registerCommand("package-extension", { description: "Package extension loaded", handler() {} });
		pi.registerTool({
			name: "package_dynamic_tool", label: "Package dynamic tool", description: "Extension-owned tool probe",
			parameters: { type: "object", properties: {}, additionalProperties: false },
			async execute() { return { content: [], details: {} }; },
		});
	}`);
	writeFileSync(join(packageDirectory, "skills", "package-skill", "SKILL.md"), "---\nname: package-skill\ndescription: Package skill loading probe\n---\n# Probe\n");
	writeFileSync(join(packageDirectory, "prompts", "package-prompt.md"), "Package prompt loading probe.");
	writeFileSync(join(packageDirectory, "themes", "package-theme.json"), readFileSync(fileURLToPath(new URL("../../../themes/nightowl.json", import.meta.url)), "utf8"));

	const fileExtension = join(agentDir, "extensions", "file-extension.ts");
	writeFileSync(fileExtension, `export default function (pi) {
		pi.registerCommand("file-extension", { description: "File extension loaded", handler() {} });
	}`);
	const probe = join(agentDir, "extensions", "probe.ts");
	const resultPath = join(root, "result.json");
	writeFileSync(probe, `import { writeFileSync } from "node:fs";
		export default function (pi) {
			pi.on("session_start", (_event, ctx) => {
				writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify({
					commands: pi.getCommands().map((command) => command.name),
					tools: pi.getActiveTools(),
				}));
				ctx.shutdown();
			});
		}`);
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({
		packages: [packageDirectory, "npm:herdr-parent-resource-fixture-does-not-exist-7f4c9"],
	}));

	const globalConfig = join(root, "herdr-global.json");
	writeFileSync(globalConfig, JSON.stringify({ personas: { reviewer: {
		packages: ["parent-resource-fixture"],
		extensions: ["file-extension", "probe"],
		skills: ["package-skill"],
	} } }));
	const configuration = loadSubagentConfiguration(root, fileURLToPath(new URL("../agents", import.meta.url)), undefined, { globalConfig, globalAgents: join(root, "global-agents") });
	const reviewer = configuration.personas.find(({ name }) => name === "reviewer");
	const catalog = await discoverParentResourceCatalog({ cwd: root, agentDir, projectTrusted: true });
	assert.ok(!catalog.packages.some(({ name }) => name.includes("does-not-exist")));
	assert.ok(catalog.installFailures.some(({ source, message }) => source.includes("does-not-exist") && /did not resolve without installation/.test(message)));
	assert.equal(existsSync(join(agentDir, "npm", "node_modules", "herdr-parent-resource-fixture-does-not-exist-7f4c9")), false, "missing npm source must be skipped, not installed");
	const loadout = resolveParentLoadout(catalog, {
		packages: reviewer.packages,
		extensions: reviewer.extensions,
		skills: reviewer.skills,
	}, true);
	assert.deepEqual(loadout.packages.map(({ name, version }) => ({ name, version })), [{ name: "parent-resource-fixture", version: "1.2.3" }]);
	assert.ok(loadout.extensions.every(({ path }) => path.startsWith(root)));
	assert.ok(loadout.skills.every(({ path }) => path.startsWith(root)));
	assert.equal(loadout.prompts.length, 1);
	assert.equal(loadout.themes.length, 1);

	const args = childPiArgs({
		id: "probe",
		sessionFile: join(root, "session.jsonl"),
		projectTrusted: true,
		tools: ["read"],
		extensions: loadout.extensions.map(({ path }) => path),
		skills: loadout.skills.map(({ path }) => path),
		promptTemplates: loadout.prompts.map(({ path }) => path),
		themes: loadout.themes.map(({ path }) => path),
	}, join(root, "system.md"));
	writeFileSync(join(root, "system.md"), "Parent resource loading probe.");
	const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_HERDR_SUBAGENTS_CHILD: "1" };
	for (const key of Object.keys(env)) if (key.startsWith("HERDR_") || key === "PI_HERDR_SUBAGENTS_TASK_DIR" || key === "PI_HERDR_SUBAGENTS_PARENT_PANE_ID") delete env[key];
	const result = spawnSync(process.env.PI_TEST_BINARY?.trim() || "pi", [...args, "--offline"], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
	assert.equal(result.error, undefined, String(result.error));
	assert.equal(result.status, 0, result.stderr || result.stdout);
	const loaded = JSON.parse(readFileSync(resultPath, "utf8"));
	for (const command of ["file-extension", "package-extension", "skill:package-skill", "package-prompt", "parent"]) assert.ok(loaded.commands.includes(command), `Missing ${command}: ${JSON.stringify(loaded)}`);
	assert.ok(loaded.tools.includes("read"));
	assert.ok(loaded.tools.includes("package_dynamic_tool"), JSON.stringify(loaded));
	assert.ok(loaded.tools.includes("subagent_report"));
	assert.ok(!loaded.tools.includes("bash"));
	assert.ok(!loaded.tools.includes("codemode"));
	console.log("PASS real Pi reuses exact parent package resources, skips missing installs, and preserves Extension-owned tools under built-in isolation");
} finally {
	rmSync(root, { recursive: true, force: true });
}
