// What an agent said and did, read from its session file after its terminal is closed. Nothing is started or changed.
import { readFile, stat } from "node:fs/promises";

const PAGE = 120, LONG = 6000, LARGEST = 64 * 1024 * 1024;
const LABELS = { read: "读", edit: "改", write: "写", grep: "搜", find: "找", ls: "看目录", task_plan: "报步骤", task_ask: "提问", task_report: "汇报" };
const textOf = (content) => typeof content === "string" ? content : (content ?? []).map((part) => part.type === "text" ? part.text : part.type === "image" ? "[图片]" : "").filter(Boolean).join("\n");
/** The end of a long text: that is where a command says how it went. */
const end = (text) => text.length > LONG ? `…\n${text.slice(-LONG)}` : text;
const start = (text) => text.length > LONG ? `${text.slice(0, LONG)}\n…` : text;
function titleOf(name, input = {}) {
	if (typeof input.command === "string") return `$ ${input.command}`;
	return [LABELS[name] ?? name, input.path ?? input.pattern].filter((part) => typeof part === "string").join(" ");
}

/** The items of one session, oldest first: what it was told, what it said, and each tool with its output. */
export function historyOf(source) {
	const entries = [];
	// The last line can be half written when Pi was killed.
	for (const line of source.split("\n")) if (line) { try { entries.push(JSON.parse(line)); } catch {} }
	// The file is a tree. Only the branch that ends at the last entry happened in the end.
	const byId = new Map(entries.filter((entry) => entry.id).map((entry) => [entry.id, entry])), branch = [];
	for (let entry = entries.at(-1); entry && !branch.includes(entry); entry = byId.get(entry.parentId)) branch.unshift(entry);
	const items = [], calls = new Map(), add = (kind, text, more) => { if (text?.trim()) items.push({ kind, text: start(text.trim()), ...more }); };
	for (const { type, customType, content, message } of branch) {
		if (type === "compaction") add("event", "整理过上下文");
		if (type === "custom_message" && customType?.startsWith("pi-bot")) add("told", textOf(content));
		if (type !== "message") continue;
		if (message.role === "user") add("user", textOf(message.content));
		if (message.role === "assistant") {
			for (const part of message.content) {
				// A tool that the model ran by itself (pi-acp).
				if (part.acp) add("tool", part.acp.command ? `$ ${part.acp.command}` : part.acp.title, { output: end(part.acp.output ?? ""), failed: part.acp.status === "failed" });
				else if (part.type === "text") add("agent", part.text);
				else if (part.type === "toolCall") { add("tool", titleOf(part.name, part.arguments), { output: "", failed: false }); calls.set(part.id, items.at(-1)); }
			}
			if (message.stopReason === "error") add("event", `模型报错：${message.errorMessage ?? ""}`);
		}
		const call = message.role === "toolResult" && calls.get(message.toolCallId);
		if (call) Object.assign(call, { output: end(typeof message.details?.diff === "string" ? message.details.diff : textOf(message.content)), failed: message.isError === true });
	}
	return items;
}

/** One page of what happened in these sessions, the last one without `before`. `from` is where it begins; 0 is the beginning. */
export async function history(files, before) {
	const items = [];
	for (const file of files) {
		if ((await stat(file)).size > LARGEST) { items.push({ kind: "event", text: "这段记录太大，手机上看不了" }); continue; }
		if (items.length) items.push({ kind: "event", text: "换了新会话" });
		items.push(...historyOf(await readFile(file, "utf8")));
	}
	const to = Math.min(before ?? items.length, items.length), from = Math.max(0, to - PAGE);
	return { items: items.slice(from, to), from };
}
