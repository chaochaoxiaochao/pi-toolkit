// Loaded by the bot service into the main conversation and the task conversations.
import * as piAi from "@earendil-works/pi-ai";
import { StringEnum } from "@earendil-works/pi-ai";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { bindSessionJobRuntime, cacheRefreshFromPi } from "@maxiaochao/pi-toolkit-core/session-jobs";
import { type TSchema, Type } from "typebox";
import { connectSession, MESSAGE_TYPE } from "../src/session.ts";

/** Compact early: everything that matters is in the ledger, and a small context is cheap to read again. */
const COMPACT_TOKENS = 40_000;
/** A context that is still large after compaction must grow this much before the next try. */
const COMPACT_GROWTH = 10_000;

/** What a compacted task conversation keeps word for word besides the ledger's text: the last few messages it received. */
const KEEP_MESSAGES = 3;

const task = Type.Integer({ description: "任务编号" });
const tools: Record<string, { label: string; description: string; parameters: TSchema }> = {
	project_list: { label: "查项目", description: "列出能动的项目：名字、别名、目录、检查命令。", parameters: Type.Object({}) },
	project_add: {
		label: "加项目", description: "用户说要管某个目录，或要新建项目时用。不是用户说的就不要用。",
		parameters: Type.Object({
			dir: Type.Optional(Type.String({ description: "绝对路径或 ~ 开头。新建时可以不写，用默认位置" })), name: Type.Optional(Type.String({ description: "项目名，默认用目录名。新建时用简短的英文" })),
			create: Type.Optional(Type.Boolean({ description: "新建一个空项目" })), aliases: Type.Optional(Type.Array(Type.String(), { description: "用户平时怎么叫它" })),
		}),
	},
	task_list: { label: "看任务", description: "从账本读进行中的任务：状态、步骤、决定、汇报。", parameters: Type.Object({}) },
	task_dispatch: {
		label: "派活", description: "把一件事派给一个新伙伴。马上返回，有结果会叫醒你，不要等。",
		parameters: Type.Object({
			project: Type.String({ description: "项目名或别名，来自 project_list" }),
			title: Type.String({ description: "几个字的任务名，用户在手机上看它" }),
			goal: Type.String({ description: "派活说明：用户的原话、负责什么、别碰什么、怎样算完成" }),
			steps: Type.Optional(Type.Array(Type.String(), { description: "只给大任务：有先后顺序的步骤。每步由新伙伴做，通过后才做下一步" })),
			readonly: Type.Optional(Type.Boolean({ description: "只查不改，例如查原因、单独审查" })),
			model: Type.Optional(Type.String({ description: "用户指定伙伴的模型时才填，格式 provider/id" })),
		}),
	},
	task_reply: { label: "回答伙伴", description: "回答伙伴的提问，或追加要求。主对话对大任务使用时，会转给它的任务对话。", parameters: Type.Object({ task, text: Type.String({ description: "给伙伴的话，要能直接照着做" }) }) },
	task_judge: {
		label: "验收", description: "判断一次汇报：通过或退回。",
		parameters: Type.Object({ task, report: Type.Integer({ description: "汇报编号" }), verdict: StringEnum(["pass", "return"] as const), reason: Type.String({ description: "依据；退回时写清哪里不对、要改成什么" }) }),
	},
	ask_user: {
		label: "问用户", description: "给用户发一张决定卡片。只用于你不能替用户定的事。",
		parameters: Type.Object({
			task, question: Type.String({ description: "一句话的问题，不看上下文也能懂" }),
			options: Type.Array(Type.Object({ id: Type.String({ description: "简短的英文编号" }), label: Type.String({ description: "几个字" }), detail: Type.Optional(Type.String({ description: "一句话说明后果" })) }), { minItems: 2 }),
			recommended: Type.String({ description: "你建议的选项 id" }), reason: Type.String({ description: "为什么这样建议" }),
		}),
	},
	task_stop: { label: "停下", description: "停一个任务，或 all=true 停下全部。分支会保留。", parameters: Type.Object({ task: Type.Optional(task), all: Type.Optional(Type.Boolean()) }) },
	rule_set: { label: "记规则", description: "用户说“以后都这样”时记成规则；remove 填规则编号则删除。", parameters: Type.Object({ text: Type.Optional(Type.String()), remove: Type.Optional(Type.Integer()) }) },
	schedule_set: {
		label: "定时", description: "新建定时，同名则更新。先跑脚本，有输出才叫醒你。",
		parameters: Type.Object({
			title: Type.String(), when: Type.String({ description: "每天 9:00、每周一 10:00 或 每 30 分钟" }),
			script: Type.String({ description: "bash 检查脚本，在项目目录运行。项目是只读的，看远端更新用 git ls-remote。没变化就不输出；有变化就输出要点；以后不用再跑时用 exit 10" }),
			prompt: Type.String({ description: "有变化时你要做什么" }), project: Type.Optional(Type.String()),
		}),
	},
};
const CONVERSATION_TOOLS = new Set(["project_list", "task_list", "task_reply", "task_judge", "ask_user", "task_stop"]);

export default function (pi: ExtensionAPI) {
	const main = process.env.PI_BOT_ROLE === "main";
	let compactedAt = 0;
	const session = connectSession(pi, { beforeIdle: compactWhenLarge });
	const jobs = bindSessionJobRuntime(pi as any, { cacheRefresh: cacheRefreshFromPi(piAi, piCodingAgent) });

	for (const [name, tool] of Object.entries(tools)) {
		if (!main && !CONVERSATION_TOOLS.has(name)) continue;
		pi.registerTool({
			name, ...tool,
			async execute(callId, args, signal, _onUpdate, ctx) {
				const { text } = await session.link().call("tool", { name, args, key: `${ctx.sessionManager.getSessionId()}:${callId}` }, signal);
				return { content: [{ type: "text", text }], details: undefined };
			},
		});
	}

	pi.on("session_start", () => {
		// An idle task conversation always waits for its partner or the user. This job tells the shared cache refresh so;
		// the refresh stops by itself when it costs more than reading the context again. The main conversation has no such job.
		if (!main) jobs.requireRuntime().start({ kind: "pi-bot-wait", label: "等伙伴或用户", run: ({ signal }) => new Promise((resolve) => signal.addEventListener("abort", () => resolve({}), { once: true })) });
	});

	pi.on("input", (event) => { if (event.source !== "extension") session.link().report("spoke"); });

	pi.on("before_agent_start", (event) => {
		const { sections } = event.systemPromptOptions;
		if (!sections) return;
		const rules = session.rules();
		if (rules.length) sections["pi-bot-rules"] = `用户定过的规则，直接照做：\n${rules.map((rule) => `${rule.id}. ${rule.text}`).join("\n")}`;
		const own = session.info()?.task;
		if (own) sections["pi-bot-role"] = `你现在是任务 #${own.id}「${own.title}」的任务对话，只管这一个任务：回答伙伴、验收、退回。前面从主对话带来的其他事都不归你管。你不能派别的任务，不能改规则。`;
	});

	async function compactWhenLarge(ctx: ExtensionContext): Promise<void> {
		const tokens = ctx.getContextUsage()?.tokens ?? 0;
		if (tokens < Math.max(COMPACT_TOKENS, compactedAt + COMPACT_GROWTH)) return;
		compactedAt = tokens;
		await new Promise<void>((resolve) => ctx.compact({ onComplete: () => resolve(), onError: () => resolve() }));
		compactedAt = ctx.getContextUsage()?.tokens ?? compactedAt;
	}
	pi.on("session_before_compact", async (event) => {
		if (main) return;
		// The ledger already holds the task, so no model writes a summary here.
		const { text } = await session.link().call("memory", {}, event.signal);
		const starts = event.branchEntries.filter((entry: any) => entry.type === "custom_message" || (entry.type === "message" && entry.message.role === "user"));
		const recent = starts.at(-KEEP_MESSAGES) ?? { id: event.preparation.firstKeptEntryId };
		return { compaction: { summary: text, firstKeptEntryId: recent.id, tokensBefore: event.preparation.tokensBefore } };
	});
	pi.on("session_compact", async () => {
		if (!main) return;
		const { text } = await session.link().call("memory");
		pi.sendMessage({ customType: MESSAGE_TYPE, content: text, display: true, details: { kind: "note" } }, { triggerTurn: false });
	});

	if (!main) return;
	// For a phone without the Bot page and for the terminal. Only text the user types reaches a command; the model cannot call one.
	const command = (name: string, description: string, usage: string, parse: (words: string[]) => { method: string; params: unknown } | undefined) =>
		pi.registerCommand(name, {
			description,
			async handler(args: string, ctx: ExtensionCommandContext) {
				const request = parse(args.trim().split(/\s+/).filter(Boolean));
				if (!request) return ctx.ui.notify(`用法：${usage}`, "warning");
				try { await session.link().call("user", request); ctx.ui.notify("好了", "info"); }
				catch (error) { ctx.ui.notify(error instanceof Error ? error.message : String(error), "error"); }
			},
		});
	command("merge", "合入一个等你合入的任务", "/merge 任务编号", ([id]) => Number(id) ? { method: "task.merge", params: { id: Number(id) } } : undefined);
	command("sendback", "退回一个等你合入的任务", "/sendback 任务编号 哪里不对", ([id, ...words]) => Number(id) && words.length ? { method: "task.sendBack", params: { id: Number(id), reason: words.join(" ") } } : undefined);
	command("decide", "回答一张决定卡片", "/decide 决定编号 选项编号或你的话", ([id, ...words]) => Number(id) && words.length ? { method: "decision.choose", params: { id: Number(id), answer: words.join(" ") } } : undefined);
	pi.registerCommand("pending", {
		description: "看等你处理的事",
		async handler(_args: string, ctx: ExtensionCommandContext) {
			try { ctx.ui.notify((await session.link().call("user", { method: "pending", params: {} })).text, "info"); }
			catch (error) { ctx.ui.notify(error instanceof Error ? error.message : String(error), "error"); }
		},
	});
}
