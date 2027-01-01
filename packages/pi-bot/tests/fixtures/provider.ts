// Offline scripted model for the load test. No network, no credentials.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

export default function (pi: any) {
	const provider = (listed: boolean) => ({
		name: "Offline", baseUrl: "http://127.0.0.1:1", api: "pi-bot-offline", apiKey: "fixture-not-a-secret",
		models: !listed ? [] : [{ id: "echo", name: "Echo", reasoning: false, input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
		streamSimple(model: any, context: any) {
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const last = context.messages.at(-1);
				const textOf = (m: any) => typeof m.content === "string" ? m.content : m.content.map((part: any) => part.text ?? "").join("");
				const call = last.role === "user" && /^call (\w+) (.*)$/s.exec(textOf(last));
				const content = call ? [{ type: "toolCall", id: `call-${Date.now()}`, name: call[1], arguments: JSON.parse(call[2]) }]
					// As pi-acp leaves them: a line for each tool that the model ran by itself.
					: last.role === "user" && textOf(last).startsWith("own tools") ? [{ type: "text", text: "\n[File ../secret.json]\n", acp: { id: "1", title: "File" } }, { type: "text", text: "画好了。" }, { type: "text", text: "\n[ls -la]\n", acp: { id: "2", title: "ls" } }]
					: [{ type: "text", text: "echo" }];
				const message: any = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content, stopReason: call ? "toolUse" : "stop",
					usage: { input: 1000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 1010, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: message.stopReason, message });
			});
			return stream;
		},
	});
	pi.registerProvider("offline", provider(true));
	// Its models are not there when Pi picks one at startup, only when somebody asks later.
	let started = false;
	pi.on("session_start", () => { started = true; });
	pi.registerProvider("late", { ...provider(false), refreshModels: async () => started ? (await new Promise((resolve) => setTimeout(resolve, 1500)), provider(true).models) : [] });
}
