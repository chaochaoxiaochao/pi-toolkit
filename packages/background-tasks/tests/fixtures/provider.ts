// Offline fixture only. No network, real credentials, or nested model calls.
import { appendFileSync } from "node:fs";
import { createAssistantMessageEventStream, getCurrentTools } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	const record = (entry: unknown) => {
		if (process.env.BG_SMOKE_EVENTS) appendFileSync(process.env.BG_SMOKE_EVENTS, JSON.stringify(entry) + "\n");
	};
	let sequence = 0;
	const tasks = new Map<string, any>();
	const observedNotifications = new Set<string>();
	pi.registerProvider("bg-fixture", {
		name: "Offline background-task fixture", baseUrl: "http://127.0.0.1:1", api: "bg-fixture",
		apiKey: "fixture-not-a-secret",
		models: [{ id: "deterministic", name: "Offline fixture (no network)", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
		streamSimple(model, context) {
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const last = context.messages.at(-1) as any;
				const text = typeof last?.content === "string" ? last.content : (last?.content ?? []).filter((block: any) => block.type === "text").map((block: any) => block.text).join("\n");
				const media = context.messages.some((message: any) => JSON.stringify(message.content).includes("background demo job"));
				const tools = getCurrentTools(context.messages);
				record({ event: "request", lastRole: last?.role, text: text.slice(0, 2000), tools: tools.map((tool) => tool.name),
					backgroundDescription: tools.find((tool) => tool.name === "background_task")?.description,
					bashDescription: tools.find((tool) => tool.name === "bash")?.description,
					bashRunInBackgroundDescription: tools.find((tool) => tool.name === "bash")?.parameters?.properties?.run_in_background?.description });
				const calls: { name: string; arguments: any }[] = [];
				const startBg = (args: any) => calls.push({ name: "bash", arguments: { ...args, run_in_background: true } });
				const manageBg = (args: any) => calls.push({ name: "background_task", arguments: args });
				if (last?.role !== "toolResult") {
					if (text.includes("Start two background demo jobs")) {
						startBg({ command: "set -e\nexport BG_DEMO=1\nexport CI=1\npython3 demo-job.py build", description: "Build progress", timeout: 120 });
						startBg({ command: "set -e\nexport BG_DEMO=1\nexport CI=1\npython3 demo-job.py tests", description: "Test suite", timeout: 120 });
					} else if (text.includes("Start one background demo job")) {
						startBg({ command: "set -e\nexport BG_DEMO=1\nexport CI=1\npython3 demo-job.py build", description: "Build progress", timeout: 120 });
					} else if (text.includes("Start the second background demo job")) {
						startBg({ command: "set -e\nexport BG_DEMO=1\nexport CI=1\npython3 demo-job.py tests", description: "Test suite", timeout: 120 });
					} else if (text.includes("SMOKE_START")) {
						startBg({ command: "sleep 9; printf 'BUILD SUCCESSFUL\\n'", description: "Release build", timeout: 30 });
						startBg({ command: "sleep 300", description: "Cancel this task", timeout: 300 });
						startBg({ command: "sleep 300", description: "Slot three", timeout: 300 });
						startBg({ command: "sleep 300", description: "Slot four", timeout: 300 });
						startBg({ command: "printf fifth", description: "Slot five" });
					} else if (text.includes("SMOKE_CANCEL")) {
						for (const label of ["Cancel this task", "Slot three", "Slot four"]) {
							const item = tasks.get(label);
							if (item) manageBg({ action: "cancel", id: item.id });
						}
					} else if (text.includes("SMOKE_OUTPUT")) {
						manageBg({ action: "output", id: tasks.get("Release build").id });
					} else if (text.includes("SMOKE_LONG")) {
						startBg({ command: "echo $$ > shell.pid; sleep 300 & echo $! > child.pid; wait", description: "Lifecycle cleanup check", timeout: 300 });
					} else if (text.includes("SMOKE_PROMOTE")) {
						calls.push({ name: "bash", arguments: { command: "printf 'PROMOTE_BEFORE\\n'; echo $$ > promote.pid; while [ ! -f promote.release ]; do sleep 0.05; done; printf 'PROMOTE_AFTER\\n'", description: "Manual Alt+G promote" } });
					} else if (text.includes("SMOKE_GUIDANCE")) {
						startBg({ command: "sleep 300", description: "Guidance check", timeout: 300 });
					} else if (text.includes("SMOKE_EXPOSURE")) {
						calls.push({ name: "codemode", arguments: { code: `
text({ discovered: ALL_TOOLS.some(t => t.name === "background_task"), available: "background_task" in tools });
try { await tools.background_task({ action: "list" }); text("UNEXPECTED_SUCCESS"); }
catch { text("BACKGROUND_CALL_BLOCKED"); }
try { await tools.bash({ command: "touch should-not-exist", run_in_background: true }); text("UNEXPECTED_BASH_BG"); }
catch { text("BASH_BG_BLOCKED"); }` } });
					}
				}
				const message: any = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content: [], stopReason: calls.length ? "toolUse" : "stop",
					usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
				stream.push({ type: "start", partial: message });
				if (calls.length) {
					for (const call of calls) {
						const index = message.content.length;
						message.content.push({ type: "toolCall", id: `fixture-${++sequence}`, ...call });
						stream.push({ type: "toolcall_start", contentIndex: index, partial: message });
						stream.push({ type: "toolcall_end", contentIndex: index, toolCall: message.content[index], partial: message });
					}
				} else {
					const reply = text.includes("[Background task finished]") ? (media ? "Background jobs finished. Their status and captured logs remain available with Alt+J." : "BACKGROUND_NOTIFICATION_RECEIVED")
						: media
							? `${tasks.size === 1 ? "One demo job is" : "Both demo jobs are"} running. Click the shell count below to inspect live output; closing the panel does not stop the job.`
							: "Main agent is ready; accepted background tasks keep running.";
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
	pi.on("session_start", (_event, ctx) => {
		record({ event: "loaded", tools: pi.getAllTools().map((tool) => tool.name), commands: pi.getCommands().map((command) => command.name) });
		if (ctx.hasUI) ctx.ui.setTitle("Pi Background Tasks Smoke");
	});
	pi.on("agent_settled", () => record({ event: "settled" }));
	pi.on("tool_execution_end", (event) => {
		const data = event.result.structuredContent as any;
		if (event.toolName === "bash" && data?.background_task_id && data.task) tasks.set(data.task.description, data.task);
		record({ event: "tool_end", name: event.toolName, isError: event.isError, result: event.result });
	});
	pi.on("context", (_event, ctx) => {
		// Both boundary entries and idle messages are persisted before the provider request.
		// Key by entry ID so two actual notifications for the same tasks remain observable.
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "custom_message" || observedNotifications.has(entry.id)) continue;
			observedNotifications.add(entry.id);
			record({ event: "custom", entryId: entry.id, type: entry.customType, details: entry.details });
		}
	});
}
