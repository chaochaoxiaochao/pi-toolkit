// Loaded by the bot service into every partner: reporting, asking, and holding pushes and deletes for the user.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { StringEnum } from "@earendil-works/pi-ai";
import * as piAi from "@earendil-works/pi-ai";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { publishReport, readReport, registerAgentReport, type ReportAttempt } from "@maxiaochao/pi-toolkit-core/agent-report";
import { bindSessionJobRuntime, cacheRefreshFromPi } from "@maxiaochao/pi-toolkit-core/session-jobs";
import { Type } from "typebox";
import { danger, leavesTaskBranch } from "../service/guard.mjs";
import { sandboxedCommand } from "../service/sandbox.mjs";
import { doing } from "../service/texts.mjs";
import { connectSession } from "../src/session.ts";

const ATTEMPT_ENTRY = "pi-bot-attempt";
/** All a read-only partner may use. Any other tool, also from an extension or MCP server, could change something. */
const READ_TOOLS = new Set(["read", "grep", "find", "ls", "bash", "task_report", "task_ask", "web_search", "source_check", "fetch_content", "get_search_content"]);

const ReportParameters = Type.Object({
	status: StringEnum(["done", "partial", "blocked"] as const, { description: "done 完成；partial 部分完成；blocked 做不了" }),
	summary: Type.String({ minLength: 1, description: "做了什么。先说结果，用户在手机上看这段话" }),
	verification: Type.String({ description: "怎么验证的：跑了什么命令，结果是什么" }),
	decisions: Type.Array(Type.Object({ what: Type.String({ minLength: 1 }), why: Type.String() }), { description: "你自己定了哪些事，每件写依据。没有就填空数组" }),
	check: Type.Optional(Type.Object({ command: Type.String({ minLength: 1, description: "一条 bash 命令，在只有已提交内容的干净目录里能跑通，出错时退出码不是 0。依赖也由它装" }), why: Type.String({ description: "从哪里找到的，或为什么这样检查" }) }, { description: "这个项目的检查命令。只在项目还没有，或原来的坏了时填。合入后服务每次都用它复查" })),
	deviations: Type.String({ description: "和要求不同的地方。没有就填空字符串" }),
	handoff: Type.String({ description: "交给下一步的内容。没有就填空字符串" }),
});
const AskParameters = Type.Object({
	question: Type.String({ minLength: 1, description: "一个问题，带上判断它需要的背景" }),
	options: Type.Array(Type.String()), recommended: Type.String({ description: "你建议选哪个" }), reason: Type.String({ description: "依据" }),
});

export default function (pi: ExtensionAPI) {
	const directory = process.env.PI_BOT_ATTEMPTS!;
	let current: ReportAttempt | undefined;
	const open = (attemptId: string): ReportAttempt => ({ attemptId, reportPath: join(directory, `${attemptId}.report.json`), reminderPath: join(directory, `${attemptId}.reminder`) });
	const reported = () => !!current && !!readReport(current);
	const reminded = () => !!current && existsSync(current.reminderPath);
	const renew = () => { current = open(randomUUID()); pi.appendEntry(ATTEMPT_ENTRY, { attemptId: current.attemptId }); };

	pi.on("session_start", (_event, ctx) => {
		const entry = ctx.sessionManager.getEntries().findLast((item: any) => item.type === "custom" && item.customType === ATTEMPT_ENTRY) as any;
		current = entry && open(entry.data.attemptId);
	});
	const jobs = bindSessionJobRuntime(pi as any, { cacheRefresh: cacheRefreshFromPi(piAi, piCodingAgent) });
	// A reviewer or command in the background wakes the partner when it is done. Until then nothing is missing.
	const waiting = () => !!jobs.runtime()?.list().some((job) => job.status === "running" && job.accepted && !job.foreground);
	const session = connectSession(pi, {
		waiting,
		hello: () => ({ missing: !!current && !reported() && reminded() }),
		beforeDelivery: () => { if (!current || reported() || reminded()) renew(); },
	});
	const publish = (name: string, kind: "report" | "ask", params: object) => {
		// The user took over in the terminal after a report: this is a new one.
		if (!current || reported()) renew();
		publishReport(name, current!.reportPath, { attemptId: current!.attemptId, kind, ...params });
		session.link().tell("report");
	};

	registerAgentReport(pi, {
		name: "task_report", label: "汇报", description: "交活：汇报这次做的结果。只有调用它才算完成，调用后这一轮就结束。", parameters: ReportParameters,
		async execute(_id, params) {
			publish("task_report", "report", params);
			return { content: [{ type: "text" as const, text: "已汇报，等结果。" }], details: undefined };
		},
	}, {
		attempt: () => waiting() && !reported() && !session.lastError() ? undefined : current,
		validate: () => {},
		reminder: { customType: "pi-bot-reminder", content: "你还没有汇报。做完了就用 task_report 汇报；没做完就继续做；拿不准就用 task_ask 提问。" },
		onMissing: () => session.link().tell("missing"),
		onError: () => session.link().tell("error", { message: session.lastError() ?? "模型报错" }),
	});
	pi.registerTool({
		name: "task_ask", label: "提问", description: "问一个 AGENTS.md 和代码里都找不到答案的问题。调用后这一轮结束，答案会作为新消息送来。", parameters: AskParameters,
		async execute(_id, params) {
			publish("task_ask", "ask", params);
			return { content: [{ type: "text" as const, text: "已提问，等回答。" }], details: undefined, terminate: true };
		},
	});

	// What runs right now, for the phone. A blocked call never starts, and news that cannot be sent now is not worth sending later.
	const running = new Map<string, string>();
	const tellDoing = () => session.link().report("doing", { text: [...running.values()].at(-1) ?? "" });
	pi.on("tool_result", (event) => { if (running.delete(event.toolCallId)) tellDoing(); });
	pi.on("agent_end", () => running.clear());
	const starts = (event: { toolCallId: string; toolName: string; input: unknown }) => { running.set(event.toolCallId, doing(event.toolName, event.input as object)); tellDoing(); };

	pi.on("tool_call", async (event, ctx) => {
		const { readonly, sandbox, branch } = session.info()?.task ?? { readonly: true, sandbox: null, branch: null };
		if (readonly && !READ_TOOLS.has(event.toolName)) return { block: true, reason: `这是只读任务，不能用 ${event.toolName}。` };
		if (event.toolName !== "bash") return starts(event);
		const { command } = event.input as { command: string };
		if (/\bpi-bot\s+(merge|project|rules|install|uninstall)\b|\b(bot|agents)\.sock\b|\bherdr\b.*\b(agent|pane)\s+(prompt|send-keys|send-text|run)\b/.test(command)) return { block: true, reason: "合入、bot 的设置和其他终端只能由用户操作。" };
		const wrong = branch && leavesTaskBranch(command, { ...branch, cwd: ctx.cwd });
		if (wrong) return { block: true, reason: wrong };
		const what = danger(command);
		if (!what && !readonly) return starts(event);
		if (!what) {
			if (!sandbox) return { block: true, reason: "这台电脑没装 bubblewrap，只读任务不能用 bash。用 read、grep、find、ls 查看。" };
			starts(event);
			(event.input as { command: string }).command = sandboxedCommand(sandbox, command);
			return;
		}
		// Hold the call until the user decides. The service runs the command; it never runs here.
		const { text } = await session.link().call("confirm", { command, cwd: ctx.cwd, danger: what, key: event.toolCallId }, ctx.signal);
		return { block: true, reason: text };
	});
}
