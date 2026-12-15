import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

type Family = "openai" | "anthropic" | "google";
type ModelIdentity = Pick<NonNullable<ExtensionContext["model"]>, "id" | "provider" | "api">;
type ExtensionRequest = { add(path: string): void };

export function providerFamily(model: ModelIdentity | undefined): Family | undefined {
	if (!model || model.api === "pi-acp" || model.api === "antigravity-acp") return;
	const id = model.id.toLowerCase().split("/").at(-1)!;
	if (
		/^(?:(?:[a-z0-9-]+\.)?openai\.)?(?:(?:chat)?gpt-|(?:o[134]|codex)(?:-|:|$))/.test(id)
		|| (id === "chat-latest" && (model.provider === "openai" || model.provider === "azure-openai-responses" || model.api === "openai-responses" || model.api === "azure-openai-responses"))
	) return "openai";
	if (/^(?:(?:[a-z0-9-]+\.)?anthropic\.)?claude-/.test(id)) return "anthropic";
	if (id.startsWith("gemini-")) return "google";
	if (model.provider === "claude-cage" || model.api === "claude-cage") return "anthropic";
}

function readInstructions(family: Family): string {
	try {
		return readFileSync(join(getAgentDir(), "providers", `${family}.md`), "utf8").trim();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return readFileSync(new URL(`../../global/providers/${family}.md`, import.meta.url), "utf8").trim();
	}
}

export default function providerInstructions(pi: ExtensionAPI): void {
	pi.events.on("provider-instructions:extension-request", (request: ExtensionRequest) => {
		request.add(fileURLToPath(import.meta.url));
	});

	pi.on("context_with_system", (event, ctx) => {
		const head = event.messages[0];
		if (head?.role !== "system") return;
		// Pi resolves virtual/routed models later in prepareRequest, so ctx.model safely yields undefined here.
		const family = providerFamily(ctx.model);
		if (!family) return;
		const instructions = readInstructions(family);
		if (!instructions) return;

		return {
			messages: [
				{ ...head, sections: { ...head.sections, provider_instructions: instructions } },
				...event.messages.slice(1),
			],
		};
	});
}
