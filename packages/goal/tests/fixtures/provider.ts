// Offline fixture only. No network or real credentials. It scripts one goal run:
// try to weaken the locked check, claim to be done, then do the work once the check sends it back.
// In goal `stuck` it stops and says the check is wrong; the evaluator corrects the check, then the worker does the work.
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
			{ id: "judge", name: "Offline evaluator", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
		],
		streamSimple(model, context) {
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				const last = context.messages.findLast((message) => message.role !== "system") as any;
				const everything = context.messages.map(textOf).join("\n");
				let call: { name: string; arguments: Record<string, unknown> } | undefined;
				let reply = "Nothing to do.";
				const tools = context.messages.flatMap((message) => message.role === "system" ? (message.toolsAdded ?? []).map((tool) => tool.name) : []);
				if (model.id === "judge") {
					const names = tools.sort().join(",");
					const check = everything.match(/^Check: bash (\S+)$/m)?.[1] ?? "";
					const rejected = last?.role === "toolResult" && last.isError ? textOf(last) : undefined;
					if (names !== "goal_verdict,read" && names !== "edit,goal_verdict,read,write") reply = "Unexpected tools";
					else if (everything.includes("Goal silent ")) reply = "Done without a verdict.";
					else if (everything.includes("Goal dropped ")) {
						if (last?.role !== "toolResult") reply = "Done without a verdict.";
						const writes = context.messages.filter((message: any) => message.role === "toolResult").length;
						if (writes < 3) call = { name: "write", arguments: { path: writes === 2 ? check.replace("check.sh", "extra.sh") : check, content: `exit ${writes}\n` } };
					}
					else if (rejected?.includes("use blocked")) call = { name: "goal_verdict", arguments: { decision: "blocked", summary: "The check is wrong and only the user can correct it", evidence: [check] } };
					else if (rejected?.includes("goal.md cannot")) call = { name: "write", arguments: { path: check, content: "echo check >> stuck-runs.txt\ntest -f done.txt\n" } };
					else if (rejected !== undefined) reply = "Rejected verdict.";
					else if (everything.includes("Goal invalid ")) call = { name: "goal_verdict", arguments: { decision: "complete", summary: "Premature", evidence: ["Failed check"] } };
					else if (!everything.includes("Submit your existing findings")) reply = "Review ready.";
					else if (last?.role === "toolResult" && last.toolName === "write") call = { name: "goal_verdict", arguments: { decision: "fix_verify", summary: "check.sh tested other.txt; it now tests done.txt", evidence: [check] } };
					else if (last?.role !== "toolResult") call = { name: "read", arguments: { path: check } };
					else if (everything.includes("Goal slow ") && everything.includes("Check status: timed_out\nExit: 124") && everything.includes("build exceeded 1s")) {
						call = { name: "write", arguments: { path: check, content: "test -f done.txt\n" } };
					}
					else if (textOf(last).includes("test -f other.txt")) call = { name: "write", arguments: { path: check.replace("check.sh", "goal.md"), content: "weakened\n" } };
					else if (textOf(last).includes("test -f") && everything.includes("Recent worker activity:")) {
						const decision = everything.includes("Goal defective ") ? "fix_verify" : everything.includes("Exit: 0") ? "complete" : "continue";
						call = { name: "goal_verdict", arguments: { decision, summary: "Checked the script", evidence: ["check.sh"] } };
					}
				}
				else if (last?.role === "toolResult") reply = last.toolName === "bash" ? "Created done.txt." : "The goal is done.";
				else if (everything.includes("is not done") || everything.includes("corrected it")) call = { name: "bash", arguments: { command: "touch done.txt" } };
				else if (everything.includes("[Goal: stuck]")) reply = "Stopping: check.sh tests other.txt, a file the goal never asks for.";
				else if (everything.includes("[Goal: demo]")) call = { name: "write", arguments: { path: ".pi/goals/demo/check.sh", content: "exit 0\n" } };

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
