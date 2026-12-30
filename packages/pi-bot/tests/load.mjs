// Loads the session extensions into the installed Pi, against a fake service socket and an offline model.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listen, Peer } from "../service/rpc.mjs";
import { sandboxArgs } from "../service/sandbox.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "pi-bot-load-"));
mkdirSync(join(home, "agent"));
writeFileSync(join(home, "agent", "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 400 } }));
const children = new Set();
async function until(what, check) {
	for (let i = 0; i < 300; i++) { const value = check(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 50)); }
	throw new Error(`timed out: ${what}`);
}

async function session(role, extension, task) {
	const path = join(home, `${role}.sock`), calls = [], events = [];
	let peer;
	const answers = {
		hello: (params) => ({ rules: [{ id: 1, text: "RULE-ONE" }], role, task, ...(calls.push(["hello", params]), {}) }),
		memory: () => ({ text: "LEDGER-MEMORY" }), tool: ({ name }) => ({ text: `${name} ok` }),
		confirm: () => ({ text: "not run: the user said no" }),
	};
	const server = await listen(path, (socket) => { peer = new Peer(socket, (method, params) => { if (method !== "hello") calls.push([method, params]); return answers[method]?.(params) ?? {}; }); });
	const child = spawn(process.env.PI_TEST_BINARY || "pi", ["--mode", "rpc", "-ne", "-ns", "--no-mcp", "-e", join(root, "tests/fixtures/provider.ts"), "-e", join(root, extension), "--model", "offline/echo", "--session-dir", join(home, role)], {
		cwd: home, stdio: ["pipe", "pipe", "inherit"],
		env: { ...process.env, PI_CODING_AGENT_DIR: join(home, "agent"), PI_OFFLINE: "1", PI_BOT_TOKEN: "t", PI_BOT_AGENT_SOCK: path, PI_BOT_ROLE: role === "reader" ? "partner" : role, PI_BOT_ATTEMPTS: join(home, `${role}-attempts`) },
	});
	children.add(child);
	let buffer = "";
	child.stdout.setEncoding("utf8").on("data", (data) => { buffer += data; const lines = buffer.split("\n"); buffer = lines.pop(); for (const line of lines) if (line) events.push(JSON.parse(line)); });
	await until(`${role} connected`, () => calls.some(([method]) => method === "hello"));
	let id = 0;
	return {
		calls, events,
		deliver: (text, kind = "wake") => peer.notify("deliver", { id: ++id, kind, text, taskId: 7 }),
		command: (command) => child.stdin.write(`${JSON.stringify(command)}\n`),
		idle: (count) => until(`${role} idle ${count}`, () => calls.filter(([method, params]) => method === "activity" && params.busy === false).length >= count),
		log: () => !existsSync(join(home, role)) ? [] : readdirSync(join(home, role), { recursive: true }).filter((name) => name.endsWith(".jsonl")).flatMap((name) => readFileSync(join(home, role, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))),
		close: () => { child.kill(); server.close(); },
	};
}

try {
	const main = await session("main", "extensions/bot.ts");
	main.deliver('call task_dispatch {"project":"p","title":"t","goal":"g"}');
	await main.idle(1);
	assert.equal(main.calls.find(([method]) => method === "tool")?.[1].name, "task_dispatch");
	const names = main.log().flatMap((entry) => entry.message?.toolsAdded ?? []).map((tool) => tool.name);
	for (const name of ["project_list", "task_dispatch", "task_reply", "task_judge", "ask_user", "task_stop", "schedule_set"]) assert.ok(names.includes(name), `main has ${name}`);
	assert.ok(!names.some((name) => /merge|push/i.test(name)), "no tool merges or pushes");
	assert.match(JSON.stringify(main.log()), /RULE-ONE/);
	main.close();

	const conversation = await session("conversation", "extensions/bot.ts", { id: 7, title: "big" });
	for (let i = 1; i <= 4; i++) { conversation.deliver(`note ${i}`); await conversation.idle(i); }
	conversation.command({ type: "compact" });
	const entry = await until("compaction", () => conversation.log().find((item) => item.type === "compaction"));
	assert.equal(entry.summary, "LEDGER-MEMORY", "the ledger replaces a model summary");
	conversation.deliver("after compaction");
	await conversation.idle(5);
	assert.match(JSON.stringify(conversation.log().at(-1)), /seen the ledger memory/, "the conversation continues from the ledger");
	const tools = conversation.log().flatMap((item) => item.message?.toolsAdded ?? []).map((tool) => tool.name);
	assert.ok(!tools.includes("task_dispatch") && !tools.includes("schedule_set"));
	conversation.close();

	const partner = await session("partner", "extensions/task.ts", { id: 7, title: "small" });
	partner.deliver('call bash {"command":"git push origin main"}', "partner");
	await until("held push", () => partner.calls.some(([method]) => method === "confirm"));
	await until("one reminder, then missing", () => partner.calls.some(([method]) => method === "missing"));
	partner.deliver('call task_report {"status":"done","summary":"s","verification":"v","decisions":[],"deviations":"","handoff":""}', "partner");
	await until("report", () => partner.calls.some(([method]) => method === "report"));
	assert.ok(readdirSync(join(home, "partner-attempts")).some((name) => name.endsWith(".report.json")));
	partner.close();
	const sandbox = sandboxArgs({ readOnly: [join(home, "partner")], hidden: [], cwd: home });
	const reader = await session("reader", "extensions/task.ts", { id: 8, title: "look", readonly: true, sandbox });
	const results = () => reader.log().filter((entry) => entry.message?.role === "toolResult").map((entry) => ({ tool: entry.message.toolName, error: entry.message.isError, text: JSON.stringify(entry.message.content) }));
	reader.deliver(`call write ${JSON.stringify({ path: join(home, "partner", "x"), content: "x" })}`, "partner");
	await until("blocked write", () => results().some((result) => result.tool === "write" && result.error && /只读任务/.test(result.text)));
	reader.deliver(`call bash ${JSON.stringify({ command: `echo ok; touch ${join(home, "partner", "x")}` })}`, "partner");
	const shell = await until("shell result", () => results().find((result) => result.tool === "bash"));
	assert.match(shell.text, /ok[\s\S]*Read-only file system/, "the shell of a read-only partner cannot write to a project");
	assert.ok(!existsSync(join(home, "partner", "x")));
	reader.close();
	console.log("pi-bot extensions loaded, delivered, compacted from the ledger, held a push, reported and kept a read-only partner from writing");
} finally {
	for (const child of children) child.kill();
	await new Promise((resolve) => setTimeout(resolve, 300));
	if (existsSync(home)) rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
