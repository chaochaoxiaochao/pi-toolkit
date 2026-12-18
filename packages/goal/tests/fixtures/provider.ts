// Offline fixture only. No network or real credentials. It scripts one goal run:
// try to weaken the locked check, claim to be done, then do the work once the check sends it back.
// Its decision model accepts every rubric item once done.txt shows up in the evidence.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const textOf = (message: any): string => typeof message?.content === "string" ? message.content
	: (message?.content ?? []).map((block: any) => block.type === "text" ? block.text : "").join("\n");

export default function (pi: ExtensionAPI) {
	let sequence = 0;
	pi.registerProvider("goal-fixture", {
		name: "Offline goal fixture", baseUrl: "http://127.0.0.1:1", api: "goal-fixture", apiKey: "fixture-not-a-secret",
		models: [
			{ id: "deterministic", name: "Offline fixture (no network)", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
			{ type: "classifier", id: "judge", name: "Offline judge fixture", api: "goal-fixture-judge", input: ["text"], contextWindow: 64000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
		] as any,
		classifiers: {
			"goal-fixture-judge": {
				async classify(model: any, context: any) {
					const done = String(context.state?.evidence ?? "").includes("### done.txt") || context.state?.evidence === "OK";
					const answers = Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: done ? 0.9 : 0.1 }]));
					return { api: model.api, provider: model.provider, model: model.id, answers, stopReason: "stop" } as any;
				},
			},
		} as any,
		streamSimple(model, context) {
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const last = context.messages.at(-1) as any;
				const everything = context.messages.map(textOf).join("\n");
				let call: { name: string; arguments: Record<string, unknown> } | undefined;
				let reply = "Nothing to do.";
				if (last?.role === "toolResult") reply = last.toolName === "bash" ? "Created done.txt." : "The goal is done.";
				else if (everything.includes("is not done")) call = { name: "bash", arguments: { command: "touch done.txt" } };
				else if (everything.includes("[Goal: demo]")) call = { name: "write", arguments: { path: "tests/acceptance/demo.sh", content: "exit 0\n" } };

				const message: any = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content: [], stopReason: call ? "toolUse" : "stop",
					usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
				stream.push({ type: "start", partial: message });
				if (call) {
					message.content.push({ type: "toolCall", id: `fixture-${++sequence}`, ...call });
					stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
					stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: message.content[0], partial: message });
				} else {
					message.content.push({ type: "text", text: reply });
					stream.push({ type: "text_start", contentIndex: 0, partial: message });
					stream.push({ type: "text_delta", contentIndex: 0, delta: reply, partial: message });
					stream.push({ type: "text_end", contentIndex: 0, content: reply, partial: message });
				}
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		},
	});
}
