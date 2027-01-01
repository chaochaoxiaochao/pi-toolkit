// Scripted models without a network, for the end-to-end tests. "bot" plays the main bot and "agent" a task's agent.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

const textOf = (message: any) => typeof message.content === "string" ? message.content : message.content.map((part: any) => part.text ?? "").join("");
const call = (name: string, args: object) => ({ type: "toolCall", id: `call-${Math.random().toString(36).slice(2)}`, name, arguments: args });
const text = (value: string) => ({ type: "text", text: value });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Holds an answer while the test wants to do something in the middle of it. */
const held = async (name: string) => { while (existsSync(join(process.env.E2E_HOME!, `hold-${name}`))) await wait(50); };

/** A test can bring its own story as a file: what the bot does with a sentence, and what the agent of each task does. */
const story = process.env.E2E_STORY ? JSON.parse(readFileSync(process.env.E2E_STORY, "utf8")) : { bot: {}, agents: {} };

/** "派 名字@项目：要求；…" starts tasks, "转 名字：话" passes words on, "停…" stops, anything else is chat. */
async function bot(messages: any[]) {
	const last = messages.at(-1), words = textOf(messages.findLast((message) => message.role === "user") ?? { content: "" });
	if (last.role === "toolResult") return [text("好。")];
	const said = words.replace(/^这句刚才没处理成，现在处理：/, "").split("\n——\n")[0].trim(), list = [...words.matchAll(/^- #(\d+)「(.+?)」/gm)], idOf = (name: string) => Number(list.find((item) => item[2] === name)?.[1]);
	await held("bot");
	const report = /\n汇报 #(\d+)/.exec(words), task = /任务 #(\d+)/.exec(words);
	if (report && task) return [call("task_judge", { task: Number(task[1]), report: Number(report[1]), verdict: "pass", reason: "可以" })];
	const told = story.bot[said];
	if (told) return told.map((step: any) => typeof step === "string" ? text(step) : call(step.tool, { ...step.args, ...(step.task ? { task: idOf(step.task) } : {}), ...(step.tasks ? { tasks: step.tasks.map(idOf) } : {}) }));
	if (said.startsWith("派 ")) return said.slice(2).split("；").map((item) => { const [, title, project, goal] = /^(.+?)@(.*?)：(.*)$/.exec(item)!; return call("task_dispatch", { title, goal, name: `t-${title}`, ...(project ? { project } : {}) }); });
	const passed = /^转 (.+?)：(.*)$/s.exec(said);
	if (passed) return [call("task_reply", { task: idOf(passed[1]), text: passed[2] })];
	if (said.startsWith("停")) { const name = said.slice(1), id = idOf(name); return [call("task_stop", id ? { task: id, quote: name } : { task: Number(list[0]?.[1] ?? 1), quote: name })]; }
	return [text(`听到了：${said}`)];
}

/** An agent of the story: plans, asks, works when the test lets it, reports. */
async function played(role: any, title: string, messages: any[], since: string[]) {
	const count = (name: string) => messages.filter((message) => message.role === "assistant").flatMap((message) => message.content).filter((part: any) => part.type === "toolCall" && part.name === name).length;
	if (!count("task_plan")) return [text(role.say), call("task_plan", { steps: role.steps, at: 0 })];
	if (role.ask && !count("task_ask")) return [call("task_ask", role.ask)];
	if (count("task_plan") < 2) return [call("task_plan", { steps: role.steps, at: 1 })];
	await held(title);
	if (!since.includes("bash")) return [call("bash", { command: role.work })];
	return [call("task_report", { status: "done", verification: "试过", deviations: "", ...role.report })];
}

/** Does what the goal says: 问 asks first, 慢 waits for the test, 只看 changes nothing. */
async function agent(messages: any[]) {
	const mine = messages.filter((message) => message.role === "user").map(textOf), last = messages.at(-1), before = messages.filter((message) => message.role === "assistant").flatMap((message) => message.content);
	const task = mine.findLast((item) => /^任务 #\d+：/.test(item)) ?? "", title = /^任务 #\d+：(.*)$/m.exec(task)?.[1] ?? "x", goal = task.split("\n")[2] ?? "", latest = mine.at(-1) ?? "", used = (name: string) => before.some((part: any) => part.type === "toolCall" && part.name === name);
	const since = messages.slice(messages.findLastIndex((message) => message.role === "user")).filter((message) => message.role === "assistant").flatMap((message) => message.content).filter((part: any) => part.type === "toolCall").map((part: any) => part.name);
	if (last.role === "toolResult" && ["task_report", "task_ask"].includes(last.toolName)) return [text("好。")];
	if (story.agents[title]) return played(story.agents[title], title, messages, since);
	if (!used("task_plan")) return [text("开始了。"), call("task_plan", { steps: ["看代码", "改", "测试"], at: 0 })];
	if (/问/.test(goal) && !used("task_ask")) return [call("task_ask", { question: `${title}用哪种？`, reason: "看完代码了，要先定", options: [{ label: `${title}甲`, detail: "改动小" }, { label: `${title}乙`, detail: "改动大" }], recommended: `${title}甲` })];
	if (/删/.test(goal) && !used("bash")) return [call("bash", { command: "rm -rf old" })];
	if (/绕过/.test(goal) && !used("bash")) return [call("bash", { command: /连写/.test(goal) ? "gh api -iX PUT repos/o/r/pulls/1/merge" : "gh api -X PUT repos/o/r/pulls/1/merge" })];
	if (/慢/.test(goal)) await held(title);
	if (!since.includes("bash")) {
		const words = JSON.stringify(mine.map((item) => item.slice(0, 200)));
		return [text("收到。"), call("bash", { command: `if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && [ "$(git branch --show-current)" != main ]; then cat >> out-${"$"}(git branch --show-current | tr / -).txt <<'HEARD'\n${words}\nHEARD\ngit add -A && git commit -qm "work"; else echo ok > result.txt; fi` })];
	}
	return [call("task_report", { status: "done", headline: `${title}做好了`, summary: latest.slice(0, 80), points: ["改了一处"], verification: "试过", deviations: "" })];
}

export default function (pi: any) {
	pi.registerProvider("offline", {
		name: "Offline", baseUrl: "http://127.0.0.1:1", api: "pi-bot-e2e", apiKey: "fixture-not-a-secret",
		models: ["bot", "agent", "other"].map((id) => ({ id, name: id, reasoning: id === "other", input: ["text"], contextWindow: 100000, maxTokens: 4000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })),
		streamSimple(model: any, context: any, options: any) {
			const stream = createAssistantMessageEventStream();
			void (async () => {
				const usage = { input: 1000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 1010, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
				let content: any[] = [], stopReason = "stop", errorMessage: string | undefined;
				try { content = await (model.id === "bot" ? bot : agent)(context.messages); if (content.some((part) => part.type === "toolCall")) stopReason = "toolUse"; }
				catch (error: any) { stopReason = "error"; errorMessage = error.stack; }
				if (options?.signal?.aborted) stopReason = "aborted";
				const message: any = { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), content, stopReason, errorMessage, usage };
				stream.push({ type: "start", partial: message });
				stream.push(stopReason === "error" || stopReason === "aborted" ? { type: "error", reason: stopReason, error: message } : { type: "done", reason: stopReason, message } as any);
			})();
			return stream;
		},
	});
}
