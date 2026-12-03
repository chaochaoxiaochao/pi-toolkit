import { loadSubagentConfiguration } from "../src/config.ts";

export function smokePersona(cwd, agentsDirectory, model, paths) {
	const discovery = loadSubagentConfiguration(cwd, agentsDirectory, undefined, paths);
	const reviewer = discovery.personas.find(({ name }) => name === "reviewer");
	if (!reviewer) throw new Error("Real Herdr smoke requires a reviewer Persona.");
	return {
		model: model?.trim() || reviewer.model,
		thinking: reviewer.thinking,
		packages: reviewer.packages,
		extensions: reviewer.extensions,
		skills: reviewer.skills,
	};
}
