import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./run.mjs";

const HELP = `pi-bot：一个 bot 统筹所有项目

  pi-bot install                    装成开机常驻的服务并启动（systemd 用户服务）
  pi-bot uninstall                  停止并卸载服务，账本和分支都保留
  pi-bot status                     看服务、主对话和任务
  pi-bot serve [--home DIR] [--config FILE] [--herdr-session NAME]
                                    在前台运行
  pi-bot project add <目录> [--name 名字] [--alias 别名]... [--check 命令] [--setup 准备命令]
  pi-bot project list
  pi-bot project remove <名字>
  pi-bot merge <任务编号>           合入一个等你合入的任务
  pi-bot rules [remove <编号>]      看或删规则
`;
const DEFAULTS = { bot: { model: "openai-codex/gpt-6.3-astra", thinking: "medium" }, maxPartners: 3 };
const UNIT = "pi-bot.service";

function options(args, flags) {
	const values = {}, rest = [];
	for (let i = 0; i < args.length; i++) {
		if (!args[i].startsWith("--")) { rest.push(args[i]); continue; }
		const name = args[i].slice(2);
		if (!flags.includes(name) || args[i + 1] === undefined) throw new Error(`不认识的参数 ${args[i]}，或者它缺少值`);
		(values[name] ??= []).push(args[++i]);
	}
	return { values, rest, one: (name) => values[name]?.at(-1) };
}

export function readConfig(path) {
	const input = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
	const config = { bot: { ...DEFAULTS.bot, ...input.bot }, maxPartners: input.maxPartners ?? DEFAULTS.maxPartners, projects: input.projects ?? [] };
	if (!/^[^/\s]+\/\S+$/.test(config.bot.model)) throw new Error(`${path}：bot.model 要写成 provider/id`);
	if (!Number.isInteger(config.maxPartners) || config.maxPartners < 1) throw new Error(`${path}：maxPartners 要是正整数`);
	if (!Array.isArray(config.projects) || config.projects.some((item) => typeof (item?.dir ?? item) !== "string")) throw new Error(`${path}：projects 要是目录的列表`);
	return config;
}

const agentDir = () => join(homedir(), ".pi", "agent");
const defaultHome = () => join(agentDir(), "pi-bot");

export function request(socket, method, params = {}) {
	return new Promise((done, fail) => {
		const client = net.connect(socket, () => client.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`));
		let data = "";
		client.setEncoding("utf8").on("data", (chunk) => {
			data += chunk;
			if (!data.includes("\n")) return;
			client.destroy();
			const reply = JSON.parse(data.slice(0, data.indexOf("\n")));
			if (reply.error) fail(new Error(reply.error.message)); else done(reply.result);
		});
		client.on("error", (error) => fail(new Error(/ENOENT|ECONNREFUSED/.test(error.code) ? "bot 服务没有运行。先运行 pi-bot install 或 pi-bot serve" : error.message)));
	});
}

async function serve(args) {
	const parsed = options(args, ["home", "config", "herdr-session"]);
	const home = resolve(parsed.one("home") ?? defaultHome());
	const config = readConfig(resolve(parsed.one("config") ?? join(agentDir(), "pi-bot.json")));
	mkdirSync(home, { recursive: true, mode: 0o700 });
	if (await request(join(home, "bot.sock"), "bot.main").then(() => true, () => false)) throw new Error("bot 服务已经在运行");
	const { BotService } = await import("./bot-service.mjs");
	const service = new BotService({ home, config, session: parsed.one("herdr-session") ?? "bot" });
	const end = new Promise((done) => { for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, done); });
	await service.start();
	console.log(`bot 服务已启动：${home}`);
	await end;
	service.stop();
	process.exit(0);
}

async function systemctl(...args) {
	// A plain SSH command may lack the address of the user's service manager.
	const result = await run("systemctl", ["--user", ...args], { env: { XDG_RUNTIME_DIR: `/run/user/${process.getuid()}`, ...process.env } });
	if (result.code !== 0) throw new Error(`systemctl --user ${args.join(" ")}：${result.stderr.trim()}`);
}

/** What has to be there before a service makes sense. Said before anything is changed. */
async function missing() {
	if (process.platform !== "linux") return "现在只支持带 systemd 的 Linux";
	const lacks = [];
	for (const name of ["pi", "herdr", "git", "systemctl"]) if ((await run("bash", ["-c", `command -v ${name}`])).code !== 0) lacks.push(name);
	if (lacks.length) return `缺少 ${lacks.join("、")}。装好后再试`;
	const packages = await run("pi", ["list"]);
	if (packages.code === 0 && !/pi-toolkit|herdr-subagents/.test(packages.stdout)) return "缺少审查用的 Herdr Subagents。先运行 pi install npm:@maxiaochao/pi-herdr-subagents";
}

async function install() {
	const problem = await missing();
	if (problem) throw new Error(problem);
	const config = join(agentDir(), "pi-bot.json");
	if (!existsSync(config)) writeFileSync(config, `${JSON.stringify(DEFAULTS, null, 2)}\n`);
	readConfig(config);
	const bin = fileURLToPath(new URL("../bin/pi-bot", import.meta.url));
	const directory = join(homedir(), ".config", "systemd", "user");
	mkdirSync(directory, { recursive: true });
	const quote = (value) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;
	// KillMode=process keeps the Herdr session and running partners alive when the service stops.
	writeFileSync(join(directory, UNIT), `[Unit]
Description=pi-bot service

[Service]
ExecStart=${quote(process.execPath)} ${quote(bin)} serve
Environment=${quote(`PATH=${process.env.PATH}`)}
WorkingDirectory=%h
KillMode=process
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
`);
	await systemctl("daemon-reload");
	await systemctl("enable", UNIT);
	await systemctl("restart", UNIT);
	console.log(`已安装并启动 ${UNIT}。\n登录前也要运行的话，再执行：loginctl enable-linger\n下一步：告诉 bot 要管哪些目录，或写进 ${config} 的 projects。`);
}

export async function main([command, ...args]) {
	const socket = join(defaultHome(), "bot.sock");
	try {
		if (command === "serve") return await serve(args);
		if (command === "install") return await install();
		if (command === "uninstall") { await systemctl("disable", "--now", UNIT); console.log("已停止。账本在 ~/.pi/agent/pi-bot，要重新启用就运行 pi-bot install。"); return; }
		if (command === "status") {
			const [main, { tasks, decisions }] = [await request(socket, "bot.main"), await request(socket, "bot.overview")];
			console.log(main.paneId ? `主对话就绪：herdr session attach ${main.herdrSession}` : "主对话还在启动");
			for (const task of tasks.filter((item) => !["merged", "done", "stopped"].includes(item.status))) console.log(`#${task.id} ${task.title} · ${task.project} · ${task.status}${task.notice ? ` · ${task.notice}` : ""}`);
			console.log(`等你处理：${decisions.length + tasks.filter((task) => task.status === "awaiting_merge").length}`);
			return;
		}
		if (command === "merge" && args.length === 1) { const { task } = await request(socket, "task.merge", { id: Number(args[0]) }); console.log(task.status === "merged" ? "已经合入" : "已排队合入，用 pi-bot status 看结果"); return; }
		if (command === "rules") {
			if (args[0] === "remove") await request(socket, "rule.remove", { id: Number(args[1]) });
			for (const rule of (await request(socket, "rule.list")).rules) console.log(`${rule.id}. ${rule.text}`);
			return;
		}
		if (command === "project") {
			const parsed = options(args.slice(1), ["name", "alias", "check", "setup"]);
			if (args[0] === "add" && parsed.rest.length === 1) {
				const dir = resolve(parsed.rest[0]);
				const { project } = await request(socket, "project.add", { dir, name: parsed.one("name") ?? basename(dir), aliases: parsed.values.alias ?? [], check: parsed.one("check"), setup: parsed.one("setup") });
				console.log(`已登记 ${project.name}：${project.dir}（合入 ${project.base}）${project.check ? "" : "\n没有检查命令。第一个改它的伙伴会找一条或补一条，也可以用 --check 自己定。"}${project.check && !project.setup ? "\n合入时，检查在只有已提交内容的干净目录里跑。要先装依赖的话，加上 --setup，例如 --setup \"npm ci\"。" : ""}`);
				return;
			}
			if (args[0] === "remove" && parsed.rest.length === 1) { await request(socket, "project.remove", { name: parsed.rest[0] }); console.log("已移除"); return; }
			if (args[0] === "list") { for (const item of (await request(socket, "project.list")).projects) console.log(`${item.name}\t${item.dir}\t${item.check ?? "-"}`); return; }
		}
		console.log(HELP);
		return command === undefined || command === "help" || command === "--help" ? 0 : 2;
	} catch (error) {
		console.error(`pi-bot: ${error.message}`);
		return 1;
	}
}
