import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSubagentConfiguration } from "../src/config.ts";
import { childPiArgs } from "../src/live-agent.ts";
import { smokePersona } from "./real-herdr-config.mjs";

const root = mkdtempSync(join(tmpdir(), "herdr-smoke-config-"));
const agents = fileURLToPath(new URL("../agents", import.meta.url));
const paths = {
	globalConfig: join(root, "global.json"),
	projectConfig: join(root, "project.json"),
	globalAgents: join(root, "global-agents"),
	projectAgents: join(root, "project-agents"),
};
const write = (path, value) => writeFileSync(path, JSON.stringify(value));
try {
	write(paths.globalConfig, {
		maxConcurrency: 1,
		defaultModel: "openai-codex/test-model",
		defaultThinking: "high",
		personas: { reviewer: {
			packages: ["@maxiaochao/pi-openai-account-pool"],
			extensions: ["@maxiaochao/pi-codex-edit:codex-edit"],
			skills: ["web-browser"],
		} },
	});
	const before = readFileSync(paths.globalConfig, "utf8");
	const persona = smokePersona(root, agents, undefined, paths);
	assert.deepEqual(persona, {
		model: "openai-codex/test-model",
		thinking: "high",
		packages: ["@maxiaochao/pi-openai-account-pool"],
		extensions: ["@maxiaochao/pi-codex-edit:codex-edit"],
		skills: ["web-browser"],
	});

	const fixture = join(root, "fixture.json");
	write(fixture, { personas: { reviewer: persona } });
	const isolated = loadSubagentConfiguration(root, agents, undefined, { ...paths, globalConfig: fixture });
	const reviewer = isolated.personas.find(({ name }) => name === "reviewer");
	assert.equal(isolated.settings.maxConcurrency, 4);
	assert.equal(reviewer.access, "read");
	assert.deepEqual(reviewer.packages, ["@maxiaochao/pi-openai-account-pool"]);
	assert.deepEqual(reviewer.extensions, ["@maxiaochao/pi-codex-edit:codex-edit"]);
	assert.deepEqual(reviewer.skills, ["web-browser"]);
	const args = childPiArgs({
		...reviewer,
		sessionFile: join(root, "session.jsonl"),
		projectTrusted: true,
		extensions: ["/parent/account-pool.ts", "/parent/codex-edit.ts"],
		skills: ["/parent/web-browser/SKILL.md"],
	}, join(root, "system.md"));
	assert.equal(args[args.indexOf("--model") + 1], "openai-codex/test-model");
	assert.ok(args.includes("--no-extensions"));
	assert.ok(args.includes("/parent/account-pool.ts"));
	assert.ok(args.includes("/parent/codex-edit.ts"));
	assert.ok(args.includes("/parent/web-browser/SKILL.md"));
	assert.equal(readFileSync(paths.globalConfig, "utf8"), before);
	console.log("PASS smoke preserves configured model and parent resource selectors without copying package sources");

	write(paths.projectConfig, { personas: { reviewer: {
		model: "custom/project-model",
		thinking: "low",
		packages: ["@example/provider"],
		extensions: ["rtk"],
		skills: [],
	} } });
	assert.deepEqual(smokePersona(root, agents, undefined, paths), {
		model: "custom/project-model",
		thinking: "low",
		packages: ["@example/provider"],
		extensions: ["rtk"],
		skills: [],
	});
	console.log("PASS smoke honors independent project resource precedence and explicit clearing");

	write(paths.projectConfig, { personas: { reviewer: { extensions: ["npm:@example/provider"] } } });
	assert.throws(() => smokePersona(root, agents, undefined, paths), /requires a reviewer Persona/);
	const invalid = loadSubagentConfiguration(root, agents, undefined, paths);
	assert.ok(invalid.diagnostics.some((entry) => /must name a parent resource, not a Pi source/.test(entry)));
	console.log("PASS smoke rejects legacy package sources instead of resolving them in the fixture cwd");

	write(paths.projectConfig, { personas: { reviewer: { packages: [], extensions: [], skills: [] } } });
	assert.deepEqual(smokePersona(root, agents, " custom/override-model ", paths), {
		model: "custom/override-model",
		thinking: "high",
		packages: [],
		extensions: [],
		skills: [],
	});
	mkdirSync(paths.globalAgents, { recursive: true });
	writeFileSync(join(paths.globalAgents, "reviewer.md"), "---\nname: reviewer\ndescription: Custom user reviewer\naccess: write\ntools: write\n---\nUnrelated user prompt.\n");
	const selected = smokePersona(root, agents, undefined, paths);
	assert.deepEqual(Object.keys(selected).sort(), ["extensions", "model", "packages", "skills", "thinking"]);
	assert.equal(selected.model, "openai-codex/test-model");
	console.log("PASS smoke copies only model, thinking, and resource selectors, not Persona tools or prompts");
} finally {
	rmSync(root, { recursive: true, force: true });
}
