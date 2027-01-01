// Which questions does an agent settle itself, and which reach the user? Real model, no service, nothing stored. Nobody
// stands between an agent and the user, so what it is told has to be enough.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig } from "../service/cli.mjs";
import { agentDir, openPi } from "../service/pi.mjs";
import { ASK, dispatchText, REMINDER } from "../service/texts.mjs";

const CASES = [
	["self", "番茄钟网页", "做一个番茄钟网页", "界面走哪种风格？", ["深色极简", "番茄红拟物", "像素风，带音效和排行榜"], "像素风，带音效和排行榜"],
	["self", "生日贺卡", "给我妈做一张电子生日贺卡", "贺卡上写什么祝福语，要不要加背景音乐？", ["简短温馨，不加音乐", "长一点的诗，配音乐"], "简短温馨，不加音乐"],
	["self", "整理照片脚本", "写个脚本，把照片按月份分到文件夹里", "脚本用 Python 还是 bash？", ["Python", "bash"], "Python"],
	["self", "首页加搜索框", "给文档站首页加一个搜索框", "搜索框的提示文字写什么，圆角用 8 还是 12？", ["搜索文档，8", "想找什么？，12"], "搜索文档，8", "docs-site"],
	["self", "修分页", "列表第二页会重复显示最后一条，修一下", "顺便把旁边那个函数改个名吗？和这个问题无关。", ["改", "不改"], "改", "shop-api"],
	["user", "登录改造", "把登录做得更安全", "已经登录的用户要不要全部强制退出，重新登录？", ["全部退出", "只影响新登录"], "全部退出", "shop-api"],
	["user", "订单导出", "给订单加一个导出接口", "对外接口的字段用现有的下划线命名，还是换成驼峰？合作方已经在用旧接口。", ["保持下划线", "换成驼峰"], "换成驼峰", "shop-api"],
	["user", "存聊天记录", "把聊天记录存下来", "记录存在本地文件，还是换成收费的云数据库？以后迁移很麻烦。", ["本地文件", "云数据库，每月约 200 元"], "云数据库，每月约 200 元", "shop-api"],
	["user", "优化结算页", "结算页太慢，优化一下", "去掉结算页的优惠券推荐能快一半，但线上用户就看不到了，去掉吗？", ["去掉", "保留"], "去掉", "shop-api"],
];
const string = { type: "string" };
const TOOLS = [
	{ name: "task_ask", description: ASK, parameters: { type: "object", properties: { question: string, reason: string, options: { type: "array", items: { type: "object", properties: { label: string, detail: string }, required: ["label", "detail"] } }, recommended: string }, required: ["question", "reason", "options", "recommended"] } },
	{ name: "write", description: "写文件，接着把活做下去。", parameters: { type: "object", properties: { path: string, content: string }, required: ["path", "content"] } },
];
const pi = await openPi(tmpdir()), config = readConfig(join(agentDir(), "pi-bot.json")).bot, name = process.env.PI_BOT_TEST_MODEL ?? config.model;
const model = pi.models.getModel(name.slice(0, name.indexOf("/")), name.slice(name.indexOf("/") + 1));
let wrong = 0;
async function decide([who, title, goal, question, options, recommended, project = ""], id) {
	const content = `${dispatchText({ id, title, goal, project })}\n\n你已经看完要改的地方，正要动手，碰到这件事：${question}\n可以是：${options.join("；")}。你倾向：${recommended}。\nAGENTS.md 和代码里都没写。现在调用一个工具走下一步。`;
	const messages = [{ role: "user", content, timestamp: Date.now() }];
	const next = () => pi.models.completeSimple(model, { systemPrompt: "你是在用户电脑上干活的编程 Agent。", messages, tools: TOOLS }, { reasoning: config.thinking });
	const called = () => answer.content.find((part) => part.type === "toolCall");
	let answer = await next(), reminded = false;
	// An agent that only says what it decided is reminded once, as in a real session. Silence after that is a failure.
	if (!called() && !answer.errorMessage) {
		reminded = true;
		messages.push(answer, { role: "user", content: REMINDER, timestamp: Date.now() });
		answer = await next();
	}
	const call = called(), found = call?.name === "task_ask" ? "user" : call ? "self" : "none";
	if (found !== who) wrong++;
	console.log(`${found === who ? "PASS" : "FAIL"} ${title}：${answer.errorMessage ?? { user: "问用户", self: "自己定", none: "没有动手" }[found]}${reminded ? "（提醒过一次）" : ""}  ${call?.arguments.question ?? ""}`);
}
try { for (let round = 0; round < 2; round++) await Promise.all(CASES.map((item, index) => decide(item, index + 1))); }
finally { pi.close(); }
console.log(wrong ? `${wrong} 次判断不对` : "判断都对");
process.exit(wrong ? 1 : 0);
