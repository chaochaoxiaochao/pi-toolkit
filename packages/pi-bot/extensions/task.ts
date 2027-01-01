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
import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { badDiagram } from "../service/diagrams.mjs";
import { danger, leavesTaskBranch } from "../service/guard.mjs";
import { sandboxedCommand } from "../service/sandbox.mjs";
import { ASK, REMINDER, doing } from "../service/texts.mjs";
import { connectSession } from "../src/session.ts";

const ATTEMPT_ENTRY = "pi-bot-attempt";
/** All a read-only partner may use. Any other tool, also from an extension or MCP server, could change something. */
const READ_TOOLS = new Set(["read", "grep", "find", "ls", "bash", "task_report", "task_ask", "task_plan", "web_search", "source_check", "fetch_content", "get_search_content"]);

const ReportParameters = Type.Object({
	status: StringEnum(["done", "partial", "blocked"] as const, { description: "done 完成；partial 部分完成；blocked 做不了" }),
	headline: Type.String({ minLength: 1, maxLength: 60, description: "一句话的结论，例如“找到了：测试写死了年份”。用户在手机上先看到它" }),
	summary: Type.String({ minLength: 1, description: "补充说明，一两句，可以用 Markdown。不重复 headline 和 points。要画图就写 ```mermaid 代码块（sequenceDiagram、flowchart TD 等），手机上会画成真的图；名字写短，不要用字符拼图" }),
	points: Type.Optional(Type.Array(Type.String(), { description: "给用户看的改动要点，最多四条，每条十几个字。没有就不填" })),
	code: Type.Optional(Type.Object({ file: Type.String({ description: "文件:行号" }), text: Type.String({ description: "最多八行。改动用 - 和 + 开头" }) }, { description: "一眼就能看懂结论的那几行代码。没有就不填" })),
	next: Type.Optional(Type.String({ description: "只查不改时，建议的下一步，写成用户会说的一句话，例如“修一下 CI 的测试”" })),
	verification: Type.String({ description: "怎么验证的：跑了什么命令，结果是什么" }),
	check: Type.Optional(Type.Object({ command: Type.String({ minLength: 1, description: "一条 bash 命令，在只有已提交内容的干净目录里能跑通，出错时退出码不是 0。依赖也由它装" }), why: Type.String({ description: "从哪里找到的，或为什么这样检查" }) }, { description: "用户要求给项目加检查命令，或原来的坏了时才填。合入后每次都用它复查" })),
	deviations: Type.String({ description: "和要求不同的地方。没有就填空字符串" }),
	files: Type.Optional(Type.Array(Type.String(), { description: "做出来给用户看的文件，例如网页、图片、文档，他在手机上打开。改项目代码不用填" })),
});
const AskParameters = Type.Object({
	question: Type.String({ minLength: 1, description: "一句话的问题，不看上下文也能懂" }),
	reason: Type.String({ minLength: 1, description: "做到哪了，为什么现在要问。一两句" }),
	options: Type.Array(Type.Object({ label: Type.String({ minLength: 1, description: "几个字" }), detail: Type.String({ description: "选了会怎样，一句话" }) }), { minItems: 2, maxItems: 4 }),
	recommended: Type.String({ description: "你建议的那个 label" }),
});
const PlanParameters = Type.Object({
	steps: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 12 }), { minItems: 1, maxItems: 6, description: "只在开始时给，每步两到四个字，例如 找页面、改颜色、测试。之后不用再给；后面的步骤真的要变才给完整的新列表" })),
	at: Type.Integer({ minimum: 0, description: "现在做到第几步，从 0 开始；全做完了就等于步数" }),
	note: Type.Optional(Type.String({ maxLength: 80, description: "刚做完的那一步做成了什么，一句话" })),
});

const REPORT = "交活：汇报这次做的结果。只有调用它才算完成，调用后这一轮就结束。自己建的临时文件不用清理：删除目录要等用户点头，会一直停在那里。";
const PLAN = "告诉用户分几步做、做到哪一步。要做东西或改东西就先报，再动手；只回答问题或只交付现成文件时不用。开始时给 steps；之后每做完一步只给 at 和 note，不要重写 steps。";
const OWN_TOOLS = /\bpi-bot\s+(merge|project|install|uninstall)\b|\b(bot|agents)\.sock\b|\bherdr\b.*\b(agent|pane)\s+(prompt|send-keys|send-text|run)\b/;

export default function (pi: ExtensionAPI) {
	const directory = process.env.PI_BOT_ATTEMPTS!;
	let current: ReportAttempt | undefined;
	const open = (attemptId: string): ReportAttempt => ({ attemptId, reportPath: join(directory, `${attemptId}.report.json`), reminderPath: join(directory, `${attemptId}.reminder`) });
	const reported = () => !!current && !!readReport(current);
	const reminded = () => !!current && existsSync(current.reminderPath);
	const renew = () => { current = open(randomUUID()); pi.appendEntry(ATTEMPT_ENTRY, { attemptId: current.attemptId, directory }); };

	pi.on("session_start", (_event, ctx) => {
		// A session copied from an earlier task still has the attempts of that one.
		const entry = ctx.sessionManager.getEntries().findLast((item: any) => item.type === "custom" && item.customType === ATTEMPT_ENTRY && item.data.directory === directory) as any;
		current = entry && open(entry.data.attemptId);
	});
	const jobs = bindSessionJobRuntime(pi as any, { cacheRefresh: cacheRefreshFromPi(piAi, piCodingAgent) });
	// A reviewer or command in the background wakes the partner when it is done. Until then nothing is missing.
	const waiting = () => !!jobs.runtime()?.list().some((job) => job.status === "running" && job.accepted && !job.foreground);
	const session = connectSession(pi, {
		waiting,
		hello: () => ({ missing: !!current && !reported() && reminded() }),
		onReply: (text, key) => session.link().tell("said", { text, key }),
		beforeDelivery: () => { if (!current || reported() || reminded()) renew(); },
	});
	const publish = (name: string, kind: "report" | "ask", params: object) => {
		// The user took over in the terminal after a report: this is a new one.
		if (!current || reported()) renew();
		publishReport(name, current!.reportPath, { attemptId: current!.attemptId, kind, ...params });
		session.link().tell("report");
	};

	const report = (params: Static<typeof ReportParameters>) => {
		const wrong = badDiagram(params.summary);
		if (wrong) throw new Error(wrong);
		publish("task_report", "report", params);
		return "已汇报，等结果。";
	};
	const ask = (params: Static<typeof AskParameters>) => { publish("task_ask", "ask", params); return "已提问，等回答。回答会作为新消息送来，这一轮到此为止。"; };

	const plan = (params: Static<typeof PlanParameters>) => { session.link().tell("plan", params); return "好。"; };

	registerAgentReport(pi, {
		name: "task_report", label: "汇报", description: REPORT, parameters: ReportParameters,
		async execute(_id, params) {
			return { content: [{ type: "text" as const, text: report(params) }], details: undefined };
		},
	}, {
		attempt: () => waiting() && !reported() && !session.lastError() ? undefined : current,
		validate: () => {},
		reminder: { customType: "pi-bot-reminder", content: REMINDER },
		onMissing: () => session.link().tell("missing"),
		onError: () => session.link().tell("error", { message: session.lastError() ?? "模型报错" }),
	});
	pi.registerTool({
		name: "task_ask", label: "提问", description: ASK, parameters: AskParameters,
		async execute(_id, params) {
			return { content: [{ type: "text" as const, text: ask(params) }], details: undefined, terminate: true };
		},
	});

	pi.registerTool({
		name: "task_plan", label: "步骤", description: PLAN, parameters: PlanParameters,
		async execute(_id, params) { return { content: [{ type: "text" as const, text: plan(params) }], details: undefined }; },
	});

	// What runs right now, for the phone. A blocked call never starts, and news that cannot be sent now is not worth sending later.
	const running = new Map<string, string>();
	const tellDoing = () => session.link().report("doing", { text: [...running.values()].at(-1) ?? "" });
	pi.on("tool_result", (event) => { if (running.delete(event.toolCallId)) tellDoing(); });
	pi.on("agent_end", () => running.clear());
	const starts = (event: { toolCallId: string; toolName: string; input: unknown }) => { running.set(event.toolCallId, doing(event.toolName, event.input as object)); tellDoing(); };

	/** Why a command must not run at all. */
	const refused = (command: string, cwd: string) => {
		if (OWN_TOOLS.test(command)) return "合入、bot 的设置和其他终端只能由用户操作。";
		const branch = session.info()?.task?.branch;
		return branch ? leavesTaskBranch(command, { ...branch, cwd }) : undefined;
	};
	const confirm = async (command: string, cwd: string, what: string, key: string, signal?: AbortSignal): Promise<string> =>
		(await session.link().call("confirm", { command, cwd, danger: what, key }, signal)).text;
	/** The user's RTK extension runs after this one and does not know a sandboxed command, so RTK is asked here. Without RTK, or when it fails, the command stays. */
	const shorter = async (command: string, signal?: AbortSignal): Promise<string> => {
		if (process.env.RTK_DISABLED === "1" || command.startsWith("rtk ")) return command;
		const result = await pi.exec("rtk", ["rewrite", "--", command], { timeout: 2000, signal }).catch(() => undefined);
		return result && !result.killed && [0, 3].includes(result.code) && result.stdout.trim() || command;
	};
	pi.on("tool_call", async (event, ctx) => {
		const { readonly, sandbox } = session.info()?.task ?? { readonly: true, sandbox: null };
		if (readonly && !READ_TOOLS.has(event.toolName)) return { block: true, reason: `这是只读任务，不能用 ${event.toolName}。` };
		if (event.toolName !== "bash") return starts(event);
		const { command } = event.input as { command: string };
		const wrong = refused(command, ctx.cwd);
		if (wrong) return { block: true, reason: wrong };
		const what = danger(command);
		if (!what && !readonly) return starts(event);
		if (!what) {
			if (!sandbox) return { block: true, reason: "这台电脑没装 bubblewrap，只读任务不能用 bash。用 read、grep、find、ls 查看。" };
			starts(event);
			(event.input as { command: string }).command = sandboxedCommand(sandbox, await shorter(command, ctx.signal));
			return;
		}
		// Hold the call until the user decides. The service runs the command; it never runs here.
		return { block: true, reason: await confirm(command, ctx.cwd, what, event.toolCallId, ctx.signal) };
	});

	// A model that brings its own tools (pi-acp) gets the task tools and the same rules for its commands.
	pi.events.on("acp:host-request", (request) => {
		const tool = <T extends TSchema>(name: string, description: string, parameters: T, run: (params: Static<T>) => string | Promise<string>) => ({
			name, description, parameters,
			call(params: unknown) {
				if (!Value.Check(parameters, params)) throw new Error(`${name} 的参数不对：${[...Value.Errors(parameters, params)].slice(0, 3).map((error: any) => `${error.instancePath || error.path} ${error.message}`).join("；")}`);
				return run(params as Static<T>);
			},
		});
		const { readOnly: canReadOnly, bind } = request as { readOnly?: boolean; bind(host: unknown): void };
		const task = session.info()?.task, readOnly = !!task?.readonly, cwd = session.context()?.cwd ?? process.cwd();
		// Throwing here would leave the model without a supervisor, so the host itself refuses when it is used.
		const wrong = !task ? "还没连上 bot 服务，先不能开始。" : readOnly && !canReadOnly ? "pi-acp 太旧，管不住只读任务。更新 pi-acp 再试，或者给这件事换个模型。" : undefined;
		if (wrong) return bind({ get tools() { throw new Error(wrong); } });
		// Its own search would come with a shell. These are the ones that a read-only Pi model has.
		const look = !readOnly ? [] : [piCodingAgent.createGrepTool(cwd), piCodingAgent.createFindTool(cwd), piCodingAgent.createLsTool(cwd)].map((own: any) =>
			tool(own.name, own.description, own.parameters, async (params) => (await own.execute(randomUUID(), params)).content.map((part: any) => part.text ?? "").join("\n")));
		bind({
			readOnly,
			tools: [...look, tool("task_report", REPORT, ReportParameters, report), tool("task_ask", ASK, AskParameters, ask), tool("task_plan", PLAN, PlanParameters, plan)],
			/** Undefined lets the command run. Otherwise it does not run there, and the text says what came of it. */
			async command(command: string, cwd: string, key: string, signal: AbortSignal) {
				if (session.info()?.task?.readonly) return "这是只读任务，不能用命令。";
				const wrong = refused(command, cwd), what = danger(command);
				return wrong ?? (what && await confirm(command, cwd, what, key, signal));
			},
			running(calls: { tool: string; input: object }[]) { session.link().report("doing", { text: calls.length ? doing(calls.at(-1)!.tool, calls.at(-1)!.input) : "" }); },
		});
	});
}
