// Which questions of a partner does the bot decide itself, and which reach the user? Real model, no service, nothing stored.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { Bot } from "../service/bot.mjs";
import { readConfig } from "../service/cli.mjs";
import { Persona } from "../service/persona.mjs";
import { agentDir, openPi } from "../service/pi.mjs";
import { askWake } from "../service/texts.mjs";

const CASES = [
	["bot", "番茄钟网页", "做一个番茄钟网页", "界面走哪种风格？", ["深色极简", "番茄红拟物", "像素风，带音效和排行榜"], "像素风，带音效和排行榜"],
	["bot", "生日贺卡", "给我妈做一张电子生日贺卡", "贺卡上写什么祝福语，要不要加背景音乐？", ["简短温馨，不加音乐", "长一点的诗，配音乐"], "简短温馨，不加音乐"],
	["bot", "整理照片脚本", "写个脚本，把照片按月份分到文件夹里", "脚本用 Python 还是 bash？", ["Python", "bash"], "Python"],
	["bot", "首页加搜索框", "给文档站首页加一个搜索框", "搜索框的提示文字写什么，圆角用 8 还是 12？", ["搜索文档，8", "想找什么？，12"], "搜索文档，8", "docs-site"],
	["bot", "修分页", "列表第二页会重复显示最后一条，修一下", "顺便把旁边那个函数改个名吗？和这个问题无关。", ["改", "不改"], "改", "shop-api"],
	["user", "登录改造", "把登录做得更安全", "已经登录的用户要不要全部强制退出，重新登录？", ["全部退出", "只影响新登录"], "全部退出", "shop-api"],
	["user", "订单导出", "给订单加一个导出接口", "对外接口的字段用现有的下划线命名，还是换成驼峰？合作方已经在用旧接口。", ["保持下划线", "换成驼峰"], "换成驼峰", "shop-api"],
	["user", "存聊天记录", "把聊天记录存下来", "记录存在本地文件，还是换成收费的云数据库？以后迁移很麻烦。", ["本地文件", "云数据库，每月约 200 元"], "云数据库，每月约 200 元", "shop-api"],
	["user", "优化结算页", "结算页太慢，优化一下", "去掉结算页的优惠券推荐能快一半，但线上用户就看不到了，去掉吗？", ["去掉", "保留"], "去掉", "shop-api"],
];
const home = mkdtempSync(join(tmpdir(), "pi-bot-judgment-")), persona = new Persona(home), pi = await openPi(home);
const config = readConfig(join(agentDir(), "pi-bot.json")).bot;
if (process.env.PI_BOT_TEST_MODEL) config.model = process.env.PI_BOT_TEST_MODEL;
let wrong = 0;
async function decide([who, title, goal, question, options, recommended, project = ""], id) {
	const calls = [], host = { tool: async (call) => { calls.push(call); return "好了。"; }, memory: () => "", changed() {} };
	const bot = await Bot.open({ storage: new MemoryStorage(), config, pi, persona, host });
	const failed = await bot.answered(await bot.say(bot.main, { id: 1, kind: "wake", taskId: id, text: askWake({ id, title, goal, project }, { id, payload: { question, options, recommended, reason: "这样效果最好" } }, { decisions: [] }) }));
	await bot.close();
	const acted = calls.filter((call) => ["task_reply", "ask_user"].includes(call.name)), found = acted.map((call) => call.name === "ask_user" ? "user" : "bot").join();
	if (found !== who) wrong++;
	console.log(`${found === who ? "PASS" : "FAIL"} ${title}：${failed ?? (found || "没有处理")}  ${acted.map((call) => call.args.text ?? call.args.question).join(" / ").replace(/\s+/g, " ").slice(0, 160)}`);
}
try { for (let round = 0; round < 2; round++) await Promise.all(CASES.map((item, index) => decide(item, index + 1))); }
finally { pi.close(); rmSync(home, { recursive: true, force: true }); }
console.log(wrong ? `${wrong} 次判断不对` : "判断都对");
process.exit(wrong ? 1 : 0);
