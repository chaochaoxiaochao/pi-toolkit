// Offline scripted model for the load test. No network, no credentials.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

export default function (pi: any) {
	pi.registerProvider("offline", {
		name: "Offline", baseUrl: "http://127.0.0.1:1", api: "pi-bot-offline", apiKey: "fixture-not-a-secret",
		models: [{ id: "echo", name: "Echo", reasoning: false, input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
		streamSimple(model: any, context: any) {
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const last = context.messages.at(-1);
				const textOf = (m: any) => typeof m.content === "string" ? m.content : m.content.map((part: any) => part.text ?? "").join("");
				const everything = context.messages.filter((m: any) => m.role !== "system").map(textOf).join("\n");
				const call = last.role === "user" && /^call (\w+) (.*)$/s.exec(textOf(last));
				const content = call ? [{ type: "toolCall", id: `call-${Date.now()}`, name: call[1], arguments: JSON.parse(call[2]) }]
					: [{ type: "text", text: everything.includes("LEDGER-MEMORY") ? "seen the ledger memory" : `echo ${"word ".repeat(300)}` }];
				const message: any = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content, stopReason: call ? "toolUse" : "stop",
					usage: { input: 1000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 1010, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		},
	});
}
