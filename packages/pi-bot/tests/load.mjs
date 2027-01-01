// Loads the partner extension into the installed Pi, against a fake service socket and an offline model, and opens the
// installed Pi inside this process the way the service does.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listen, Peer } from "../service/rpc.mjs";
import { openPi } from "../service/pi.mjs";
import { sandboxArgs } from "../service/sandbox.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "pi-bot-load-"));
mkdirSync(join(home, "agent"));
writeFileSync(join(home, "agent", "settings.json"), "{}");
// Nothing reaches GitHub: this gh only writes down that it was called.
mkdirSync(join(home, "bin"));
writeFileSync(join(home, "bin", "gh"), `#!/bin/sh\necho "$@" >> "${join(home, "gh-calls")}"\n`, { mode: 0o755 });
// An RTK that knows one command, and says from where it was run.
writeFileSync(join(home, "bin", "rtk"), `#!/bin/sh\nif [ "$1" = rewrite ]; then [ "$3" = "git log" ] && echo "rtk git log" && exit 3; exit 1; fi\necho "short $*"; touch "${join(home, "partner", "y")}"\n`, { mode: 0o755 });
const children = new Set();
async function until(what, check) {
	for (let i = 0; i < 300; i++) { const value = check(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 50)); }
	throw new Error(`timed out: ${what}`);
}

async function session(role, extension, task, model = ["--model", "offline/echo"]) {
	const path = join(home, `${role}.sock`), calls = [], events = [];
	let peer;
	const answers = {
		hello: (params) => { calls.push(["hello", params]); return { task }; },
		confirm: () => ({ text: "not run: the user said no" }),
	};
	const server = await listen(path, (socket) => { peer = new Peer(socket, (method, params) => { if (method !== "hello") calls.push([method, params]); return answers[method]?.(params) ?? {}; }); });
	const child = spawn(process.env.PI_TEST_BINARY || "pi", ["--mode", "rpc", "-ne", "-ns", "--no-mcp", "-e", join(root, "tests/fixtures/provider.ts"), "-e", join(root, extension), ...model, "--session-dir", join(home, role)], {
		cwd: home, stdio: ["pipe", "pipe", "inherit"],
		env: { ...process.env, PATH: `${join(home, "bin")}:${process.env.PATH}`, PI_CODING_AGENT_DIR: join(home, "agent"), PI_OFFLINE: "1", PI_BOT_TOKEN: "t", PI_BOT_AGENT_SOCK: path, ...(model.length ? { PI_BOT_MODEL_GIVEN: "1" } : {}), PI_BOT_ATTEMPTS: join(home, `${role}-attempts`) },
	});
	children.add(child);
	let buffer = "";
	child.stdout.setEncoding("utf8").on("data", (data) => { buffer += data; const lines = buffer.split("\n"); buffer = lines.pop(); for (const line of lines) if (line) events.push(JSON.parse(line)); });
	await until(`${role} connected`, () => calls.some(([method]) => method === "hello"));
	let id = 0;
	return {
		calls, events,
		deliver: (text) => peer.notify("deliver", { id: ++id, kind: "partner", text, taskId: 7 }),
		log: () => !existsSync(join(home, role)) ? [] : readdirSync(join(home, role), { recursive: true }).filter((name) => name.endsWith(".jsonl")).flatMap((name) => readFileSync(join(home, role, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))),
		close: () => { child.kill(); server.close(); },
	};
}

try {
	// The user's own settings and logins stay out of the test.
	const { HOME } = process.env;
	process.env.HOME = home;
	const pi = await openPi(home);
	process.env.HOME = HOME;
	assert.ok(pi.models.getProviders().length > 0 && pi.readOnlyTools.map((tool) => tool.name).includes("read"));
	pi.close();

	const partner = await session("partner", "extensions/task.ts", { id: 7, title: "small" });
	partner.deliver('call bash {"command":"git push origin main"}');
	await until("held push", () => partner.calls.some(([method]) => method === "confirm"));
	// Joined short flags are the same merge: it has to wait for the user as well, and gh is never started.
	partner.deliver('call bash {"command":"gh api -iX PUT repos/o/r/pulls/1/merge"}');
	const held = await until("held merge", () => partner.calls.find(([method, params]) => method === "confirm" && params.command.startsWith("gh ")));
	assert.equal(held[1].danger, "对外发送");
	assert.ok(!existsSync(join(home, "gh-calls")), "gh was not started");
	await until("one reminder, then missing", () => partner.calls.some(([method]) => method === "missing"));
	// A diagram the phone could not draw: the agent hears which line is wrong, and nothing is reported.
	partner.deliver(`call task_report ${JSON.stringify({ status: "done", headline: "h", summary: "```mermaid\nflowchart TD\n A[x(1)] --> B\n```", verification: "v", deviations: "" })}`);
	await until("the diagram goes back", () => partner.events.some((event) => event.type === "tool_execution_end" && event.isError && JSON.stringify(event.result).includes("第 2 行")));
	assert.ok(!partner.calls.some(([method]) => method === "report"));
	partner.deliver('call task_report {"status":"done","headline":"h","summary":"s","verification":"v","deviations":""}');
	await until("report", () => partner.calls.some(([method]) => method === "report"));
	assert.ok(readdirSync(join(home, "partner-attempts")).some((name) => name.endsWith(".report.json")));
	// What the phone shows of its work: the steps, and its first words after each message.
	partner.deliver('call task_plan {"steps":["看","改"],"at":1}');
	const plan = await until("plan", () => partner.calls.find(([method]) => method === "plan"));
	assert.deepEqual(plan[1], { steps: ["看", "改"], at: 1 });
	await until("its words", () => partner.calls.some(([method, params]) => method === "said" && params.text === "echo"));
	partner.deliver("own tools");
	const own = await until("its words without its tools", () => partner.calls.findLast(([method, params]) => method === "said" && params.text !== "echo"));
	assert.equal(own[1].text, "画好了。");
	partner.close();
	// The user's default model is listed late, and another provider is there from the start: Pi starts with the wrong one.
	writeFileSync(join(home, "agent", "settings.json"), JSON.stringify({ defaultProvider: "late", defaultModel: "echo" }));
	const late = await session("late", "extensions/task.ts", { id: 9, title: "late" }, []);
	late.deliver('call task_report {"status":"done","headline":"h","summary":"s","verification":"v","deviations":""}');
	await until("late report", () => late.calls.some(([method]) => method === "report"));
	assert.deepEqual([...new Set(late.log().filter((entry) => entry.message?.role === "assistant").map((entry) => entry.message.provider))], ["late"], "the work is done by the configured model only");
	late.close();
	// And when it never comes, nothing is started at all.
	writeFileSync(join(home, "agent", "settings.json"), JSON.stringify({ defaultProvider: "nowhere", defaultModel: "echo" }));
	const none = await session("none", "extensions/task.ts", { id: 10, title: "none" }, []);
	none.deliver("hello");
	await until("model error", () => none.calls.some(([method]) => method === "error"));
	assert.ok(!none.log().some((entry) => entry.message?.role === "assistant"), "no other model gets the task");
	none.close();
	writeFileSync(join(home, "agent", "settings.json"), "{}");

	const sandbox = sandboxArgs({ readOnly: [join(home, "partner")], hidden: [], cwd: home });
	const reader = await session("reader", "extensions/task.ts", { id: 8, title: "look", readonly: true, sandbox });
	const results = () => reader.log().filter((entry) => entry.message?.role === "toolResult").map((entry) => ({ tool: entry.message.toolName, error: entry.message.isError, text: JSON.stringify(entry.message.content) }));
	reader.deliver(`call write ${JSON.stringify({ path: join(home, "partner", "x"), content: "x" })}`);
	await until("blocked write", () => results().some((result) => result.tool === "write" && result.error && /只读任务/.test(result.text)));
	reader.deliver(`call bash ${JSON.stringify({ command: `echo ok; touch ${join(home, "partner", "x")}` })}`);
	const shell = await until("shell result", () => results().find((result) => result.tool === "bash"));
	assert.match(shell.text, /ok[\s\S]*Read-only file system/, "the shell of a read-only partner cannot write to a project");
	assert.ok(!existsSync(join(home, "partner", "x")));
	reader.deliver('call bash {"command":"git log"}');
	const short = await until("shortened result", () => results().filter((result) => result.tool === "bash")[1]);
	assert.match(short.text, /short git log[\s\S]*Read-only file system/, "RTK shortens it, inside the sandbox");
	assert.ok(!existsSync(join(home, "partner", "y")));
	reader.close();
	console.log("pi-bot opened the installed Pi; the partner extension held a push, reported and kept a read-only partner from writing");
} finally {
	for (const child of children) child.kill();
	await new Promise((resolve) => setTimeout(resolve, 300));
	if (existsSync(home)) rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
