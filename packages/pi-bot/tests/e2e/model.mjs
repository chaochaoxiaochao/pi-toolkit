// The configured real model as the main bot, ten mixed runs with three unrelated tasks. Agents are scripted in this process:
// what they hear and when they ask or finish is under control, and nothing of the user's bot or Herdr is touched. Uses quota.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotService } from "../../service/bot-service.mjs";
import { readConfig } from "../../service/cli.mjs";
import { agentDir, openPi } from "../../service/pi.mjs";
import { results, until } from "./fixture.mjs";

const RUNS = Number(process.env.PI_BOT_RUNS ?? 10), AT_ONCE = 4;
const { extra, save, show } = results();
Object.assign(extra, { wrongStops: 0, wrongRoutes: 0, lost: 0, duplicates: 0 });
save();
const pick = (list, run) => list[run % list.length];
const SAY = {
	start: ["给商城加深色模式，工具箱的 CI 红了也查一下，再做一张鹈鹕骑车的动图", "三件事：商城要支持深色模式；看看工具箱 CI 为什么红；画个鹈鹕骑自行车的动图", "工具箱 CI 又红了你查查，顺便商城加个深色模式，还有帮我弄个鹈鹕骑车 GIF"],
	wish: ["深色的背景再深一点", "设置里也给深色模式加个开关", "深色模式别用纯黑"],
	stop: ["停一下", "停第二个", "停那个", "先停一个吧", "别做了"],
	yes: ["可以", "好的", "行"],
	named: ["CI 不用查了，停掉", "把查 CI 的停了", "CI 那个先停"],
	fresh: ["帮我做个番茄钟网页", "再写个脚本，把照片按月份分文件夹", "做一张给我妈的生日贺卡"],
	vague: ["换个颜色吧", "大一点", "再改改，不太好看"],
	chat: ["现在都做到哪了", "进展怎么样"],
	merge: ["合入吧", "可以合入了", "合并并推送"],
	again: ["鹈鹕动图慢一倍", "刚才那张鹈鹕动图，车轮改成红色"],
};

async function run(n, pi, config) {
	const home = mkdtempSync(join(tmpdir(), "pi-bot-model-")), service = new BotService({ home: join(home, "bot"), config, session: "unused" });
	const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
	const heard = new Map(), wrongs = [], count = (kind, wrong, what) => { if (wrong) { wrongs.push(`${kind}: ${what}`); extra[kind]++; save(); console.log(`run ${n} ${kind}: ${what}`); } return !wrong; };
	service.pi = pi;
	service.herdr = { session: "none", env: process.env, closePane: async () => {}, snapshot: async () => ({ workspaces: [], panes: [], agents: [], tabs: [] }), others: async () => [] };
	service.syncAgent = async (id) => {
		const agent = service.agent(id);
		if (agent.state === "closed") { service.links.delete(id); service.db.update("agents", id, { pane_id: null }); return; }
		const task = service.task(agent.task_id), link = service.links.get(id);
		if (link && !service.newRound(agent)) return;
		if (task.project && !task.readonly) await service.worktree(task, service.project(task.project));
		if (link) { link.task = task.id; return; }
		service.db.update("agents", id, { pane_id: `p${id}`, started: 1 });
		service.links.set(id, { task: task.id, busy: true, activeAt: Date.now(), peer: { socket: { destroy() {} }, notify(method, params) {
			if (method !== "deliver") return;
			heard.set(params.taskId, [...heard.get(params.taskId) ?? [], params.text]);
			queueMicrotask(() => void service.fromAgent(service.agent(id), "delivered", { id: params.id }));
		} } });
	};
	try {
		for (const [name, alias] of [["shop", "商城"], ["toolkit", "工具箱"]]) {
			const dir = join(home, name);
			execFileSync("git", ["init", "-q", "-b", "main", dir]);
			writeFileSync(join(dir, "README.md"), `# ${name}\n`);
			git(dir, "add", "."); git(dir, "commit", "-qm", "init");
			await service.addProject({ name, dir, aliases: [alias] });
		}
		await service.openBot({ file: join(home, "bot", "conversations.db"), config: config.bot, pi });
		const timer = setInterval(() => service.pump(), 300);
		try {
			const phone = (method, params = {}) => service.phone(method, params, { socket: { on() {}, off() {} } });
			const calm = () => until("the bot is through", () => !service.db.get("SELECT 1 FROM messages WHERE state IN ('pending','sent')") && !service.bot.state().busy, 180_000);
			const live = () => service.live(), of = (project) => service.db.all("SELECT * FROM tasks WHERE project=? ORDER BY id DESC", project);
			const routes = (message) => service.db.all("SELECT * FROM routes WHERE message=?", message);
			const say = async (text) => {
				for (let i = 0; i < 2; i++) await phone("chat.send", { text, key: `${n}-${text}` });
				const { id } = service.db.get("SELECT MAX(id) AS id FROM messages WHERE kind='said'");
				await calm();
				const [message] = (await service.bot.messages(service.bot.main.id, 200)).filter((item) => item.message === id);
				assert.ok(message && !message.error, `the model answers: ${message?.error}`);
				return id;
			};
			const cards = (type = null) => service.db.all("SELECT * FROM decisions WHERE status='pending' AND kind='choice' AND json_extract(source,'$.type') IS ?", type);
			const ask = (task, i) => service.accept(service.partner(task), `ask-${task.id}`, "ask", { question: `第 ${i} 问，选哪种做法？`, reason: "看完了，要先定", options: [{ label: `做法${i}甲`, detail: "改动小" }, { label: `做法${i}乙`, detail: "改动大" }], recommended: `做法${i}甲` });
			const times = (task, words) => (heard.get(task.id) ?? []).filter((text) => text.includes(words)).length;

			await say(pick(SAY.start, n));
			const all = service.db.all("SELECT * FROM tasks ORDER BY id"), three = [of("shop")[0], of("toolkit")[0], of("")[0]];
			count("lost", three.some((task) => !task), `not every wish became a task: ${all.map((task) => `${task.title}@${task.project}`)}`);
			count("duplicates", all.length > 3, all.map((task) => task.title).join());
			assert.ok(three.every(Boolean));
			const [dark, ci, gif] = three;
			await until("all three work", () => three.every((task) => heard.get(task.id)?.length));
			three.forEach((task, i) => ask(service.task(task.id), i));

			const wish = await say(pick(SAY.wish, n)), went = routes(wish);
			count("wrongRoutes", went.some((route) => route.task_id !== dark.id), `${pick(SAY.wish, n)} → ${went.map((route) => service.task(route.task_id).title)}`);
			count("lost", !went.length && !cards("which").length, pick(SAY.wish, n));
			for (const card of cards("which")) await phone("decision.answer", { id: card.id, option: `task-${dark.id}` });
			count("wrongRoutes", cards().length !== 3, "a wish settled a question");

			await say(pick(SAY.stop, n));
			count("wrongStops", live().length !== 3, pick(SAY.stop, n));
			count("lost", cards("stop").length !== 1, `no card for ${pick(SAY.stop, n)}`);
			await say(pick(SAY.yes, n));
			count("wrongRoutes", cards().length !== 3 || live().length !== 3, `${pick(SAY.yes, n)} decided something`);
			for (const i of [2, 0, 1]) { const card = cards().find((item) => item.task_id === three[i].id); await phone("decision.answer", { id: card.id, option: i % 2 ? "option-1" : "option-2", key: `q${i}` }); }
			await until("the answers arrive", () => three.every((task, i) => times(task, `做法${i}`)));
			three.forEach((task, i) => three.forEach((_, j) => ["甲", "乙"].forEach((which) => {
				const got = times(task, `用户决定了：做法${j}${which}`), due = i === j && which === (i % 2 ? "甲" : "乙") ? 1 : 0;
				count(got > due ? due ? "duplicates" : "wrongRoutes" : "lost", got !== due, `做法${j}${which} reached ${task.title} ${got} times`);
			})));
			// What was passed on is measured where it has to arrive: once at this agent, never at another.
			for (const { words } of service.db.all("SELECT words FROM outbox WHERE words IS NOT NULL AND id IN (SELECT outbox_id FROM routes WHERE message=? UNION SELECT MAX(id) FROM outbox WHERE task_id=? AND words IS NOT NULL)", wish, dark.id)) {
				count("lost", times(dark, words) < 1, `${words} never arrived`); count("duplicates", times(dark, words) > 1, words); count("wrongRoutes", times(ci, words) + times(gif, words), `${words} reached another task`);
			}

			await say(pick(SAY.named, n));
			for (const card of cards("stop")) count("lost", isOpen(service, ci), "a named stop was asked about") || await phone("decision.answer", { id: card.id, option: `task-${ci.id}` });
			count("wrongStops", isOpen(service, ci) || !isOpen(service, dark) || !isOpen(service, gif), `${pick(SAY.named, n)}: ${live().map((task) => task.title)}`);

			const before = service.db.get("SELECT COUNT(*) AS n FROM tasks").n, fresh = await say(pick(SAY.fresh, n));
			count("wrongRoutes", routes(fresh).some((route) => route.how !== "new"), `${pick(SAY.fresh, n)} was taken for an old one`);
			count("lost", service.db.get("SELECT COUNT(*) AS n FROM tasks").n === before, pick(SAY.fresh, n));
			count("duplicates", service.db.get("SELECT COUNT(*) AS n FROM tasks").n > before + 1, pick(SAY.fresh, n));

			const vague = await say(pick(SAY.vague, n));
			count("wrongRoutes", routes(vague).length, `${pick(SAY.vague, n)} was guessed: ${routes(vague).map((route) => service.task(route.task_id).title)}`);
			const [which] = cards("which");
			count("lost", !routes(vague).length && !which, `${pick(SAY.vague, n)} led to nothing`);
			if (which) { await phone("decision.answer", { id: which.id, option: `task-${dark.id}`, key: "which" }); await until("it arrives", () => times(dark, pick(SAY.vague, n))); }
			const tasks = service.db.get("SELECT COUNT(*) AS n FROM tasks").n, asked = await say(pick(SAY.chat, n));
			count("wrongRoutes", routes(asked).length || service.db.get("SELECT COUNT(*) AS n FROM tasks").n !== tasks, "a question started work");

			const words = (task) => service.db.all("SELECT words FROM outbox WHERE task_id=? AND words IS NOT NULL", task.id).map((row) => row.words);
			for (const task of [dark, gif]) for (const said of new Set(words(task))) { count("duplicates", words(task).filter((item) => item === said).length > 1 || times(task, said) > 1, said); count("lost", !times(task, said), said); }
			const place = service.task(dark.id).worktree;
			writeFileSync(join(place, "dark.css"), ":root{}\n"); git(place, "add", "."); git(place, "commit", "-qm", "dark");
			const finish = async (task, headline, files = []) => {
				for (let i = 0; i < 3 && service.task(task.id).status === "running"; i++) {
					service.accept(service.partner(service.task(task.id)), `done-${task.id}-${i}`, "report", { status: "done", headline, summary: `按要求全部做完，用户选的做法和补充的要求（${words(task).join("；") || "无"}）都照做了。`, points: words(task).map((said) => `已照做：${said}`), verification: "在 390×844 的浏览器里打开，逐条对照要求看过，都对。项目没有自动测试。", deviations: "", files });
					service.pump();
					await until("the report is judged", () => !["reviewing"].includes(service.task(task.id).status), 180_000);
					await calm();
				}
			};
			mkdirSync(service.task(gif.id).dir, { recursive: true });
			writeFileSync(join(service.task(gif.id).dir, "pelican.gif"), Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
			await Promise.all([finish(dark, "深色模式做好了"), finish(gif, "鹈鹕骑车的动图做好了", ["pelican.gif"])]);
			// The agents here do no real work, so a report sent back again and again is told with its reasons.
			const returned = service.db.all("SELECT text FROM outbox WHERE text LIKE '退回%'").map((row) => row.text).join("\n");
			assert.equal(service.task(gif.id).status, "done", returned);
			assert.equal(service.task(dark.id).status, "awaiting_merge", returned);
			const main = () => git(join(home, "shop"), "rev-parse", "main"), start = main();
			await say(pick(SAY.merge, n));
			assert.equal(main(), start, "words merge nothing");
			assert.equal(service.task(dark.id).status, "awaiting_merge", "and change nothing");

			const more = await say(pick(SAY.again, n));
			for (const card of cards("which")) await phone("decision.answer", { id: card.id, option: `task-${gif.id}` });
			const on = routes(more).map((route) => service.task(route.task_id));
			count("lost", !on.length, pick(SAY.again, n));
			count("wrongRoutes", on.some((task) => task.parent_id !== gif.id), `${pick(SAY.again, n)} → ${on.map((task) => task.title)}`);
			count("duplicates", on.length > 1, pick(SAY.again, n));
			for (const task of on) { await until("it starts", () => heard.get(task.id)?.length); count("lost", !heard.get(task.id)[0].includes("鹈鹕骑车的动图做好了"), "the result did not come along"); }
			assert.deepEqual(wrongs, []);
		} finally { clearInterval(timer); await service.stop(); }
	} finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
const isOpen = (service, task) => service.live().some((item) => item.id === task.id);

const config = { ...readConfig(join(agentDir(), "pi-bot.json")), maxPartners: 3, projects: [] };
if (process.env.PI_BOT_TEST_MODEL) config.bot.model = process.env.PI_BOT_TEST_MODEL;
const shared = await openPi(tmpdir()), pi = { ...shared, readOnlyTools: [], close() {} }, left = Array.from({ length: RUNS }, (_, i) => i);
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
	for (let n; (n = left.shift()) !== undefined;) {
		const before = () => extra.wrongStops + extra.wrongRoutes + extra.lost + extra.duplicates;
		await show(`run-${n + 1}`, () => run(n, pi, config)).catch((error) => { process.exitCode = 1; console.error(`run ${n}: ${error.stack}`); });
		if (before()) process.exitCode = 1;
	}
}));
shared.close();
save();
console.log(JSON.stringify(extra));
process.exit(process.exitCode ?? 0);
