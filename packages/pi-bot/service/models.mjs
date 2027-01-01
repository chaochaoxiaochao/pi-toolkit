// The models the user can choose from, and what is chosen for the bot and for new tasks.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";

export const splitModel = (name) => ({ provider: name.slice(0, name.indexOf("/")), id: name.slice(name.indexOf("/") + 1) });

/** How deep a model can think. A level that is only another name for the next one is left out. */
export function levelsOf(model) {
	const map = model.thinkingLevelMap ?? {};
	return getSupportedThinkingLevels(model).filter((level) => level !== "minimal" || map.minimal !== (map.low ?? "low"));
}

/** Every model the user is logged in to. `own`: it brings its own tools, so it can be neither the bot nor held to reading only. */
export async function usableModels(pi) {
	return (await pi.models.getAllAvailable()).filter((model) => !model.type || model.type === "chat").map((model) => ({
		model: `${model.provider}/${model.id}`, name: model.name ?? model.id, provider: pi.models.getProvider(model.provider)?.name ?? model.provider,
		levels: levelsOf(model), window: model.contextWindow, own: pi.usesOwnTools(`${model.provider}/${model.id}`),
	}));
}

/** The choices made on the phone: `bot`, and `tasks` or null for what Pi itself starts with. */
export class Choices {
	constructor(file) { this.file = file; this.now = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}; }
	get bot() { return this.now.bot ?? null; }
	get tasks() { return this.now.tasks ?? null; }
	save(change) {
		this.now = { ...this.now, ...change };
		writeFileSync(`${this.file}.new`, JSON.stringify(this.now), { mode: 0o600 });
		renameSync(`${this.file}.new`, this.file);
	}
}
