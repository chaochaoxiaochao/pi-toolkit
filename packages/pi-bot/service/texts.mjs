// Every message the service sends into a conversation. The last "汇报 #n" or "提问 #n" is the one to act on.
const lines = (...parts) => parts.flat().filter((part) => typeof part === "string").join("\n");
const block = (title, body) => body ? `${title}\n${body}` : undefined;

export const taskName = (task) => `任务 #${task.id}「${task.title}」`;

/** What a model error means for the user, and what to do. Providers write English, commands and account names. */
export function modelTrouble(message) {
	const text = String(message), when = /约\s*\d+\s*(?:分钟|小时|天)后/.exec(text)?.[0].replace(/\s+/g, " ");
	if (/quota|rate.?limit|usage.?limit|\b429\b|额度|配额|账号池暂时都不可用/i.test(text)) return `模型额度用完了，${when ? `${when}恢复，到时再试` : "等恢复后再试"}。`;
	if (/unknown (model|provider)|no_model|找不到模型|model.*not (found|available)|no model/i.test(text)) return "模型没准备好。再试一次；还不行就在电脑上打开 Pi，看看默认模型能不能选。";
	if (/\b40[13]\b|unauthori|forbidden|api key|log ?in|token.*(expired|invalid)|登录|授权/i.test(text)) return "模型的登录失效了。在电脑上的 Pi 里重新登录，再试一次。";
	if (/timed? ?out|network|connect|fetch failed|socket|ECONN|ENOTFOUND|overloaded|\b5\d\d\b/i.test(text)) return "连不上模型服务。过一会再试一次。";
	return "模型出错了。再试一次；还不行就换个模型。";
}

/** A partner that ends without a report, in words for the user. */
export const SILENT = "伙伴停下了，没说做没做完";

/** What the partner gets: what is wanted, and how to ask and report. Nothing about process unless the user wants a review. */
export function dispatchText(task, { step, count, handoff, history } = {}) {
	return lines(
		`任务 #${task.id}：${task.title}`,
		"",
		task.goal,
		step && lines("", `第 ${step.idx + 1} 步，共 ${count} 步。这次只做这一步：`, step.text),
		block("\n前面几步的结果：", history),
		block("\n上一步的交接：", handoff),
		"",
		"产品上拿不准的，用 task_ask 问。",
		task.review && !step && "提交后用 herdr_subagents 叫 reviewer 审一遍，把上面的要求给它，审完再汇报。",
		"做完用 task_report 汇报。",
	);
}

export function finalReviewText(task, reports) {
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

function context(task, decisions) {
	return [
		`${taskName(task)}${task.project ? `，项目 ${task.project}` : ""}`,
		block("目标：", task.goal),
		decisions.length > 0 && `已经定下的事：\n${decisions.map((item) => `- ${item.question} → ${item.answer}（${item.by === "user" ? "用户定的" : "你或伙伴定的"}）`).join("\n")}`,
	];
}

export function reportWake(task, report, { decisions, evidence, stage }) {
	return lines(
		context(task, decisions), "",
		stage,
		evidence,
		`汇报 #${report.id}，原文：`, reportBody(report.payload), "",
		`对照目标判断，然后调用 task_judge（task=${task.id}，report=${report.id}）。`,
	);
}

export function askWake(task, ask, { decisions }) {
	const { question, options, recommended, reason } = ask.payload;
	return lines(
		context(task, decisions), "",
		`提问 #${ask.id}，原文：`, question,
		options?.length > 0 && `选项：${options.join("；")}`,
		recommended && `伙伴建议：${recommended}`,
		reason && `依据：${reason}`, "",
		`做错了好改的你定，用 task_reply 回答；不好改的才用 ask_user 问用户。task=${task.id}。`,
	);
}

export const stuckWake = (task, why, last) => lines(
	`${context(task, [])[0]}，卡住了。`, `原因：${why}`,
	block("伙伴最后说的话：", last), "",
	`目标：${task.goal}`, "",
	`看清原因后，用 task_reply 告诉伙伴怎么继续；没法继续就告诉用户。task=${task.id}。`,
);

export const nagWake = (wake) => lines("还没处理完，这件事要你调用工具才算数。", "", wake);
export const answerText = (words) => `回答：${words}\n\n按这个继续，做完用 task_report 汇报。`;
export const decidedText = (question, answer) => `用户决定了：${answer}\n\n问题是：${question}\n按这个继续，做完用 task_report 汇报。`;
export const conversationRole = (task) => `你现在只管任务 #${task.id}「${task.title}」：回答伙伴、验收、退回。前面的其他事都不归你管。`;
export const userWords = (task, text) => lines(`${taskName(task)}，用户在任务页说：`, text, "", `用户说的是任务 #${task.id}。需要伙伴改的，用 task_reply 转给伙伴。`);
export const forwarded = (task, text) => lines(`${taskName(task)}，主对话转来用户的话：`, text, "", `需要伙伴改的，用 task_reply 转给伙伴。`);
export const returned = (reason) => `退回：${reason}\n\n改完后重新用 task_report 汇报。`;
export const resumeText = (task) => `终端断过，现在接着做任务 #${task.id}。先看已经做了什么，不要重做，做完用 task_report 汇报。`;
export const scheduleWake = (schedule, output, failed) => lines(
	`定时「${schedule.title}」（${schedule.when_text}）${failed ? "的脚本失败了" : "有变化"}`, `要做的事：${schedule.prompt}`,
	"脚本输出：", output, "", "按“要做的事”处理，用一两句话告诉用户结果。",
);
/** `dir` stays in the note: a later wish about the same thing goes to the same place. */
export const finishedNote = (task, how) => `${taskName(task)}${how}。${task.dir ? `文件在 ${task.dir}，以后还要改它，派新任务时 dir 填这里。` : ""}`;

/** What a compacted conversation must still know, taken from the ledger instead of a model summary. */
export function taskMemory(task) {
	return lines(
		`${taskName(task)}，${task.project ? `项目 ${task.project}，` : ""}状态：${task.view.name}`,
		`目标：${task.goal}`,
		task.steps.length > 0 && `步骤：\n${task.steps.map((step) => `${step.index}. [${{ pending: "没开始", running: "进行中", passed: "已通过" }[step.status]}] ${step.text}${step.result ? ` → ${step.result}` : ""}`).join("\n")}`,
		task.decisions.length > 0 && `决定：\n${task.decisions.map((item) => `- ${item.question} → ${item.status === "pending" ? "等用户选" : item.answer}`).join("\n")}`,
		task.reports.length > 0 && `汇报：\n${task.reports.slice(-5).map((report) => `- 编号 ${report.id}（${REPORT_STATUS[report.status] ?? report.status}）${report.summary}`).join("\n")}`,
		task.returns > 0 && `已退回 ${task.returns} 次。`,
	);
}

const WORDS = {
	queued: "等空位，轮到就开始", reviewing: "伙伴做完了，正在看结果", awaiting_user: "有个问题要你定", awaiting_merge: "做好了，看过就能合入",
	done: "做完了", stopped: "做过的改动都留着",
};
/**
 * What the phone shows of a task besides its name, colour and face. The phone works nothing out by itself:
 * `words` what happens now; `notes` what nobody has checked; `card` it waits to be merged; `outcome` the line that stays in
 * the conversation; `stale` the last report is about an earlier try; `terminal` it can be opened; `track` how far it is.
 */
export function taskWords(task, { answered }) {
	const { status, steps } = task, report = task.reports.at(-1), over = ["done", "merged"].includes(status);
	const words = status === "running" ? task.doing || "伙伴正在干活" : status === "unconfirmed" ? "不确定做没做完" : status === "merged" ? `已经在 ${task.base} 里`
		: status === "awaiting_merge" && task.merging ? "收到，合好了告诉你" : status === "awaiting_user" && answered ? "已经按你说的去做" : WORDS[status];
	const changes = !!task.project && !task.readonly && !!report && ["awaiting_merge", "merged", "done"].includes(status);
	const notes = !changes ? [] : [
		!report.final && !task.review && "没审查",
		!task.check && task.diff.files > 0 && "没有自动检查",
		task.check?.later && "合入前才会跑检查",
		task.repos.length > 0 && `里面 ${task.repos.length} 个仓库没有自动检查`,
	].filter(Boolean);
	// Large tasks count their own steps, others the way to main. A question or a stop does not tell how far a small one was.
	const names = steps.length ? steps.map(() => null) : ["干活", "验收", ...(task.branch ? ["合入"] : [])];
	const at = steps.length ? steps.findIndex((step) => step.status !== "passed") : { running: 0, reviewing: 1, awaiting_merge: 2 }[status] ?? -1;
	const unknown = !steps.length && ["awaiting_user", "stopped", "unconfirmed"].includes(status);
	const now = status === "awaiting_merge" && !task.merging || status === "awaiting_user" && !answered ? "waits" : ["queued", "stopped", "unconfirmed"].includes(status) ? "" : "running";
	const track = unknown ? [] : names.map((name, i) => ({ name, state: over || (steps.length ? steps[i].status === "passed" : i < at) ? "passed" : i === at ? now : "" }));
	const step = steps.find((item) => item.status === "running"), passed = steps.filter((item) => item.status === "passed").length;
	return {
		words, notes, track, card: status === "awaiting_merge", stale: !!report && ["queued", "running"].includes(status), terminal: task.started && !["done", "merged", "stopped"].includes(status),
		outcome: { merged: `已合入 ${task.base}`, stopped: "已停下", done: "做完了" }[status] ?? null,
		progress: !steps.length ? null : task.finalReview ? `${steps.length} 步都做完了${report?.final ? "" : "，正在总审"}` : step ? `第 ${step.index} 步，共 ${steps.length} 步` : `完成 ${passed} 步，共 ${steps.length} 步`,
	};
}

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
