// Every message the service sends into a conversation. The last "汇报 #n" or "提问 #n" is the one to act on.
const lines = (...parts) => parts.flat().filter((part) => typeof part === "string").join("\n");
const block = (title, body) => body ? `${title}\n${body}` : undefined;

export const taskName = (task) => `任务 #${task.id}「${task.title}」`;

const PARTNER_RULES = (task) => [
	"要求：",
	"- 先看 AGENTS.md 和代码。那里有答案的问题自己定，并写进汇报的 decisions。",
	"- 产品行为、对外接口、数据库结构、重要依赖拿不准时，用 task_ask 提问，不要猜。",
	task.readonly
		? "- 这是只读任务：项目是只读的，写不进去，也不能提交。临时文件写到 /tmp。不要再叫 reviewer 帮手。"
		: "- 改动提交在当前分支上。项目里还有自己的仓库时（例如多仓库工作区），改动提交到那个仓库的任务分支，要推送就直接推，会先问用户，推完再汇报。\n- 不要推送当前分支，不要合入 main，不要改其他分支。推送和递归删除会先问用户。",
];

/** Asked once per project, of the first partner that changes it. */
const prepareText = ({ check, skill, own, guide }) => lines(
	"",
	"这个项目还缺让 bot 复查的东西。做完上面的事以后顺手补上，单独放一个提交：",
	check && "- 检查命令：先找现成的，看 AGENTS.md、package.json、Gradle、Makefile 和 CI 配置怎么测试、怎么构建。已有总入口就直接用。",
	check && (own
		? "  没有总入口，就把零散的命令收进 scripts/check.sh，装依赖也写进去。什么都没有就只放能做的：构建，或这次改动的小测试。"
		: "  这不是用户自己的仓库，不要往里面加检查用的文件，把完整的命令直接写进汇报，例如 npm ci && npm test。"),
	check && "  把命令写进汇报的 check。服务会在只有已提交内容的干净目录里试跑，跑通才算。不要写永远通过的检查；真的没有能自动检查的，就不填，并在 verification 里说明。",
	skill && own && `- Verify skill：照 ${guide} 的写法，给项目写 .agents/skills/verify/SKILL.md。${check ? "第一步跑检查命令，" : ""}后面写怎么真实启动、怎么试改动。`,
	"- 叫 reviewer 时说明这个提交，让它看检查是不是真的能查出错。",
);

export function dispatchText(task, project, extra = {}) {
	const { step, count, handoff, history } = extra;
	return lines(
		`任务 #${task.id}：${task.title}`,
		`项目：${project.name}${task.branch ? `，分支：${task.branch}` : ""}`,
		"",
		block("目标：", task.goal),
		step && lines("", `第 ${step.idx + 1} 步，共 ${count} 步。这次只做这一步：`, step.text),
		block("\n前面几步的结果：", history),
		block("\n上一步的交接：", handoff),
		"",
		PARTNER_RULES(task),
		!task.readonly && (step
			? "- 这一步不用单独审查，全部做完后会统一审。"
			: "- 提交后用 herdr_subagents 叫 reviewer 帮手审一遍，把上面的目标原文给它。审完再汇报。"),
		project.check_cmd && !task.readonly && project.check_by !== "user" && "- 检查命令本身坏了或过时了，就修好它，把新命令写进汇报的 check，并说明为什么换。",
		project.check_cmd && !task.readonly && `- 检查命令：${project.check_cmd}。汇报后会自动重跑。合入时还会在只有已提交内容的干净目录里再跑一次，需要的文件都要提交。`,
		project.setup_cmd && !task.readonly && `- 准备命令（装依赖等）：${project.setup_cmd}`,
		!project.check_cmd && !task.readonly && !extra.prepare && "- 这个项目还没有检查命令。这次要是补了测试，就把能跑它的命令写进汇报的 check。",
		"- 做完用 task_report 汇报。只有调用 task_report 才算交活。",
		extra.prepare && prepareText(extra.prepare),
	);
}

export function finalReviewText(task, project, reports) {
	return lines(
		`任务 #${task.id}：${task.title}`,
		"这是全部步骤做完后的总审。项目是只读的，写不进去，也不能提交。临时文件写到 /tmp。不要再叫帮手。",
		"",
		block("目标：", task.goal),
		block("\n各步的结果：", reports),
		"",
		`看 ${task.base_commit.slice(0, 12)}..HEAD 的全部改动，对照目标检查有没有做错、漏做、互相矛盾。`,
		"用 task_report 汇报：summary 先写“通过”或“不通过”，再写问题，每个问题带文件和行号。",
	);
}

export const REPORT_STATUS = { done: "完成", partial: "部分完成", blocked: "做不了" };

export function reportBody(report) {
	return lines(
		`状态：${REPORT_STATUS[report.status] ?? report.status}`,
		`做了什么：${report.summary}`,
		report.verification && `怎么验证的：${report.verification}`,
		report.check?.command && `交了检查命令：${report.check.command}（${report.check.why}）`,
		report.decisions?.length && `自己定的事：\n${report.decisions.map((item) => `- ${item.what}（${item.why}）`).join("\n")}`,
		report.deviations && `和要求不同的地方：${report.deviations}`,
		report.handoff && `交给下一步：${report.handoff}`,
	);
}

function context(task, decisions, rules) {
	return [
		`${taskName(task)}，项目 ${task.project}`,
		block("目标：", task.goal),
		decisions.length > 0 && `已经定下的事：\n${decisions.map((item) => `- ${item.question} → ${item.answer}（${item.by === "user" ? "用户定的" : "bot 或伙伴定的"}）`).join("\n")}`,
		rules.length > 0 && `用户的规则：\n${rules.map((rule) => `- ${rule.text}`).join("\n")}`,
	];
}

export function reportWake(task, report, { decisions, rules, evidence, stage }) {
	return lines(
		context(task, decisions, rules), "",
		stage,
		evidence,
		`汇报 #${report.id}，原文：`, reportBody(report.payload), "",
		`对照目标判断，然后调用 task_judge（task=${task.id}，report=${report.id}）。`,
	);
}

export function askWake(task, ask, { decisions, rules }) {
	const { question, options, recommended, reason } = ask.payload;
	return lines(
		context(task, decisions, rules), "",
		`提问 #${ask.id}，原文：`, question,
		options?.length > 0 && `选项：${options.join("；")}`,
		recommended && `伙伴建议：${recommended}`,
		reason && `依据：${reason}`, "",
		`你能定就用 task_reply 回答。产品行为、对外接口、数据库结构、重要依赖要用 ask_user 问用户。task=${task.id}。`,
	);
}

export const stuckWake = (task, why, last) => lines(
	`${taskName(task)}，项目 ${task.project}，卡住了。`, `原因：${why}`,
	block("伙伴最后说的话：", last), "",
	`目标：${task.goal}`, "",
	`看清原因后，用 task_reply 告诉伙伴怎么继续；没法继续就告诉用户。task=${task.id}。`,
);

export const nagWake = (task, wake) => lines(`还没处理完，这件事需要你调用工具才算数。`, "", wake);
export const userWords = (task, text) => lines(`${taskName(task)}，用户在任务页说：`, text, "", `用户说的是任务 #${task.id}。需要伙伴改的，用 task_reply 转给伙伴。`);
export const forwarded = (task, text) => lines(`${taskName(task)}，主对话转来用户的话：`, text, "", `需要伙伴改的，用 task_reply 转给伙伴。`);
export const returned = (reason) => `退回：${reason}\n\n改完后重新用 task_report 汇报。`;
export const resumeText = (task) => `终端断过，现在接着做任务 #${task.id}。先看一眼 git status 和已有的改动，不要重做已完成的部分，做完用 task_report 汇报。`;
export const scheduleWake = (schedule, output, failed) => lines(
	`定时「${schedule.title}」（${schedule.when_text}）${failed ? "的脚本失败了" : "有变化"}`, `要做的事：${schedule.prompt}`,
	"脚本输出：", output, "", "按“要做的事”处理，用一两句话告诉用户结果。",
);
export const finishedNote = (task, how) => `${taskName(task)}${how}。`;

const STATUS = { queued: "排队", running: "进行中", reviewing: "验收中", awaiting_user: "等用户选", awaiting_merge: "等用户合入", unconfirmed: "未确认", done: "已完成", merged: "已合入", stopped: "已停下" };

/** What a compacted conversation must still know, taken from the ledger instead of a model summary. */
export function taskMemory(task) {
	return lines(
		`${taskName(task)}，项目 ${task.project}，状态：${STATUS[task.status]}${task.branch ? `，分支：${task.branch}` : ""}`,
		`目标：${task.goal}`,
		task.steps.length > 0 && `步骤：\n${task.steps.map((step) => `${step.index}. [${{ pending: "没开始", running: "进行中", passed: "已通过" }[step.status]}] ${step.text}${step.result ? ` → ${step.result}` : ""}`).join("\n")}`,
		task.decisions.length > 0 && `决定：\n${task.decisions.map((item) => `- ${item.question} → ${item.status === "pending" ? "等用户选" : item.answer}`).join("\n")}`,
		task.reports.length > 0 && `汇报：\n${task.reports.slice(-5).map((report) => `- 编号 ${report.id}（${REPORT_STATUS[report.status] ?? report.status}）${report.summary}`).join("\n")}`,
		`bot 已退回 ${task.returns} 次。`,
	);
}
export const statusName = (status) => STATUS[status];

/**
 * What a partner's tool call means, for the phone. Only fixed words and file names: a command can hold a password.
 */
export function doing(tool, input = {}) {
	const file = String(input.path ?? "").split("/").at(-1).slice(0, 60);
	switch (tool) {
		case "bash": {
			const command = String(input.command ?? "");
			if (/\bgit\s+(commit|add)\b/.test(command)) return "正在提交";
			if (/\b(test|tests|pytest|vitest|jest|check|lint)\b/i.test(command)) return "正在跑测试或检查";
			if (/\b(build|assemble\w*|compile|tsc|make)\b/i.test(command)) return "正在构建";
			return "正在跑命令";
		}
		case "edit": case "write": return `正在改 ${file}`;
		case "read": return `正在看 ${file}`;
		case "grep": case "find": case "ls": return "正在找代码";
		case "herdr_subagents": return "正在请另一个 Agent 帮忙";
		case "web_search": case "source_check": case "fetch_content": case "get_search_content": return "正在查资料";
		case "task_report": case "task_ask": return "正在汇报";
		default: return "正在用工具";
	}
}
