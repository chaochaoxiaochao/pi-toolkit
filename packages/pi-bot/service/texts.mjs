// Every message the service sends to the bot or to an agent. The last "汇报 #n" is the one to act on.
const lines = (...parts) => parts.flat().filter((part) => typeof part === "string").join("\n");
const block = (title, body) => body ? `${title}\n${body}` : undefined;
const bullets = (items) => items.map((item) => `- ${item}`).join("\n");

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

/** The tool an agent asks the user with. What it says decides what reaches the user: see tests/judgment.mjs. */
export const ASK = "直接问用户，手机上会弹出卡片打断他。只问做错了很难改回来、并且 AGENTS.md 和代码里都没有答案的事：已经有人在用的东西要换表现、对外接口、数据怎么存、花钱。画风、文案、布局、命名、用什么写、要不要顺手多做，都不要问：选最贴近他原话、最省事的，他没提的不加。调用后这一轮结束，答案会作为新消息送来。";

/** Tool lines that an earlier version stored as the agent's words. Everything else is left as it was said. */
export const withoutTools = (words) => !/^\[(File|MCP Tool) /m.test(words) ? words : words.split("\n\n\n").filter((part) => !/^\s*\[/.test(part)).join("\n\n").trim();

/** Told once to an agent that stops without a report or a question. */
export const REMINDER = "你还没有汇报。做完了就用 task_report 汇报；没做完就继续做；拿不准就用 task_ask 提问。";

/** An agent that ends without a report, in words for the user. */
export const SILENT = "它停下了，没说做没做完";

const decided = (decisions) => decisions.map((item) => `${item.question} → ${item.answer}`);

/** What an agent gets first: what is wanted, what the user likes, and how to ask and report. */
export function dispatchText(task, { before, resumed, preferences = [], memory = [] } = {}) {
	return lines(
		`任务 #${task.id}：${task.title}`,
		"",
		task.goal,
		before ? lines("", resumed ? "这是接着你上次做的事。上次的情况：" : "这是接着以前做过的事，以前的情况：", before) : undefined,
		block("\n用户的习惯：", bullets(preferences)),
		block(`\n项目 ${task.project} 记住的事：`, bullets(memory)),
		"",
		"先用 task_plan 报一次分几步，再动手；之后每做完一步报一句进度。用户在手机上靠它看进度。",
		"好改的自己定，没提到的不加；难改回的用 task_ask 问。",
		task.review && "提交后用 herdr_subagents 叫 reviewer 审一遍，把上面的要求给它，审完再汇报。",
		"做完用 task_report 汇报。",
	);
}

/** What happened in a task that is over, for the agent that goes on with it. One that `remembers` hears only what changed since. */
export function story({ task, decisions, report, moved = false, remembers = false }) {
	return lines(
		...(remembers ? [] : [
			`目标：${task.goal}`,
			block("用户定过的事：", bullets(decided(decisions))),
			report && `结果：${[report.headline, report.summary].filter(Boolean).join("。")}`,
			report?.files?.length > 0 && `做出来的文件：${report.files.join("、")}`,
		]),
		task.status === "merged" && "上次的改动已经合入。",
		task.status === "stopped" && task.worktree && `上次被用户停下。改动都还在 ${task.worktree}，没提交的也在。`,
		moved && "目录没变，换了新分支，从最新的主分支开始。",
	);
}

export const REPORT_STATUS = { done: "完成", partial: "部分完成", blocked: "做不了" };

export function reportBody(report) {
	return lines(
		`状态：${REPORT_STATUS[report.status] ?? report.status}`,
		report.headline && `结论：${report.headline}`,
		`做了什么：${report.summary}`,
		block("改动要点：", bullets(report.points ?? [])),
		report.files?.length > 0 && `交付的文件（服务核对过，都在；用户会在卡片上看到）：${report.files.join("、")}`,
		report.verification && `怎么验证的：${report.verification}`,
		report.check?.command && `交了检查命令：${report.check.command}（${report.check.why}）`,
		report.deviations && `和要求不同的地方：${report.deviations}`,
	);
}

export function reportWake(task, report, { decisions, evidence }) {
	return lines(
		`${taskName(task)}${task.project ? `，项目 ${task.project}` : ""}`,
		`目标：${task.goal}`,
		block("用户定过的、补充过的：", bullets([...decided(decisions), ...task.wishes ?? []])),
		task.place && `做在哪里：${task.place}`,
		"", evidence,
		`汇报 #${report.id}，原文：`, reportBody(report.payload), "",
		`对照目标判断，然后调用 task_judge（task=${task.id}，report=${report.id}）。`,
	);
}

export const stuckWake = (task, why, last) => lines(
	`${taskName(task)}卡住了。`, `原因：${why}`,
	block("Agent 最后说的话：", last), "",
	`目标：${task.goal}`, "",
	`看清原因后，用 task_reply 告诉 Agent 怎么继续；没法继续就告诉用户。task=${task.id}。`,
);

export const nagWake = (wake) => lines("还没处理完，这件事要你调用工具才算数。", "", wake);
export const wish = (words) => `用户又说：${words}\n\n先用一句话回他，再按这个做。做完用 task_report 汇报。`;
export const RETRACTED = "用户撤回了这句，";
export const retracted = (words) => `${RETRACTED}它说的不是这件事，不要照它做：${words}\n已经照它改了的，改回来。然后接着做，做完用 task_report 汇报。`;
export const decidedText = (question, answer) => `用户决定了：${answer}\n\n问题是：${question}\n按这个继续，做完用 task_report 汇报。`;
export const changedText = (question, answer) => `用户改主意了，现在选：${answer}\n\n问题是：${question}\n之前按旧答案做的要改过来，做完用 task_report 汇报。`;
export const returned = (reason) => `退回：${reason}\n\n改完后重新用 task_report 汇报。`;
export const resumeText = (task) => `终端断过，现在接着做任务 #${task.id}。先看已经做了什么，不要重做，做完用 task_report 汇报。`;
export const RETRY = "刚才模型出错，断在这里了。接着做，不要重做已经做完的，做完用 task_report 汇报。";
export const NOTHING_NEW = "没有新的要求，刚才的结果不变。直接用 task_report 再汇报一次。";
export const asNew = (words, not) => lines(not ? `用户说这句不是在说「${not}」，是新的事。` : "用户选了：这句是新的事。", "用 task_dispatch 派出去。原话：", words);
export const scheduleWake = (schedule, output, failed) => lines(
	`定时「${schedule.title}」（${schedule.when_text}）${failed ? "的脚本失败了" : "有变化"}`, `要做的事：${schedule.prompt}`,
	"脚本输出：", output, "", "按“要做的事”处理，用一两句话告诉用户结果。",
);
export const finishedNote = (task, how, report) => `${taskName(task)}${how}。${report ? `结果：${report.headline || report.summary}` : ""}`;

/** Stands behind the user's words, so the bot knows what they can be about without asking. */
export function aboutNow(tasks, project) {
	return lines(
		"", "——",
		project && `他是在项目 ${project} 的页面里说的。`,
		tasks.length ? "现在的任务（服务附上的，不是用户说的）：" : "现在没有任务。",
		tasks.map((task) => `- #${task.id}「${task.title}」${task.project ? `，项目 ${task.project}` : ""}，${task.view.live ? task.view.words : `结束了：${task.view.words}`}`),
	);
}

export function taskMemory(task) {
	return lines(
		`${taskName(task)}，${task.project ? `项目 ${task.project}，` : ""}${task.view.name}：${task.view.words}`,
		`目标：${task.goal}`,
		task.view.plan.length > 0 && `步骤：${task.view.plan.map((step) => `${step.name}${{ done: "（做完）", now: "（在做）", wait: "（在等用户）" }[step.state] ?? ""}`).join("、")}`,
		block("用户定的：", bullets(task.decisions.filter((item) => ["choice", "confirm"].includes(item.kind)).map((item) => `${item.question.split("\n")[0]} → ${item.status === "pending" ? "等用户选" : item.answerLabel}`))),
		task.report && `最近的汇报：${[task.report.headline, task.report.summary].filter(Boolean).join("。")}`,
	);
}

/** What the phone shows of a task besides its name and colour. The phone works nothing out by itself. */
export function taskWords(task, { answered, pushing }) {
	const { status, report } = task, over = ["done", "merged"].includes(status), merges = !!task.project && !task.readonly;
	const steps = task.steps.length ? task.steps : ["开始", "在做", "交付"];
	const names = merges ? [...steps.filter((name) => name !== "合入"), "合入"] : steps, last = names.length - 1;
	const at = over ? names.length : status === "queued" && !task.started ? -1 : status === "awaiting_merge" ? last : status === "reviewing" ? last - (merges ? 1 : 0) : Math.min(task.at, last - (merges ? 1 : 0));
	const now = status === "awaiting_merge" && !task.merging || status === "awaiting_user" && !answered ? "wait" : ["stopped", "unconfirmed", "queued"].includes(status) ? "" : "now";
	const words = {
		queued: "排队中", running: task.doing || (task.steps[task.at] ? `在${task.steps[task.at].replace(/^在/, "")}` : "刚开始"), reviewing: "做完了，在核对", awaiting_user: answered ? "按你选的接着做" : "在等你回话",
		awaiting_merge: task.merging ? "在合入" : "做好了，等你合入", unconfirmed: task.notice || "不确定做没做完", stopped: "停下了，改动留着",
		done: report?.headline || "做好了", merged: { wait: "已合入，还没推送", now: "在推送", done: "已合入并推送" }[pushing] ?? `已合入 ${task.base}`,
	}[status];
	const changes = merges && task.diff.files > 0 && !!report;
	return {
		words, plan: names.map((name, i) => ({ name, state: i < at ? "done" : i === at ? now : "" })), terminal: task.started, card: status === "awaiting_merge",
		notes: !changes ? [] : [!task.review && "没找人审查", !task.check && "没有自动检查", task.check?.later && "合入前才会跑检查", task.repos.length > 0 && `里面 ${task.repos.length} 个仓库没有自动检查`].filter(Boolean),
	};
}

/**
 * What an agent's tool call means, for the phone. Only fixed words and file names: a command can hold a password.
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
		case "task_plan": return "";
		default: return "正在用工具";
	}
}
