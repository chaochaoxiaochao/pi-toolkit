// Finds pushes, recursive deletes and work on the wrong branch in a shell command. It stops honest mistakes; it is not a sandbox.
import { homedir } from "node:os";
import { resolve, sep } from "node:path";

/** Splits a shell command into simple commands, each a list of words. Quotes are respected; substitutions are scanned too. */
export function simpleCommands(source) {
	const commands = [];
	let words = [], word = "", started = false;
	const endWord = () => { if (started) words.push(word); word = ""; started = false; };
	const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
	const nested = (text) => commands.push(...simpleCommands(text));
	for (let i = 0; i < source.length; i++) {
		const c = source[i];
		if (c === "\\") { if (source[i + 1] !== "\n") { word += source[i + 1] ?? ""; started = true; } i++; }
		else if (c === "'") { const end = source.indexOf("'", i + 1); word += source.slice(i + 1, end < 0 ? undefined : end); started = true; if (end < 0) break; i = end; }
		else if (c === '"') {
			started = true;
			for (i++; i < source.length && source[i] !== '"'; i++) {
				if (source[i] === "\\" && /["\\$`\n]/.test(source[i + 1] ?? "")) word += source[++i];
				else if (source[i] === "$" && source[i + 1] === "(") { const end = closing(source, i + 1); nested(source.slice(i + 2, end)); i = end; }
				else if (source[i] === "`") { const end = source.indexOf("`", i + 1); if (end < 0) break; nested(source.slice(i + 1, end)); i = end; }
				else word += source[i];
			}
		}
		else if (c === "$" && source[i + 1] === "(") { const end = closing(source, i + 1); nested(source.slice(i + 2, end)); i = end; started = true; }
		else if (c === "`") { const end = source.indexOf("`", i + 1); if (end < 0) break; nested(source.slice(i + 1, end)); i = end; started = true; }
		else if (c === "#" && !started) { while (i < source.length && source[i] !== "\n") i++; endCommand(); }
		else if (c === "<" && source[i + 1] === "<" && source[i + 2] !== "<") {
			// Skip a here-document body: it is data, unless a shell reads it.
			const match = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(source.slice(i));
			if (!match) continue;
			const lineEnd = source.indexOf("\n", i);
			const rest = lineEnd < 0 ? "" : source.slice(lineEnd + 1);
			const end = new RegExp(`^\\t*${match[2].replace(/[.]/g, "\\.")}$`, "m").exec(rest);
			const body = end ? rest.slice(0, end.index) : rest;
			if (/^(ba|z|da)?sh$/.test(base(words[0]))) nested(body);
			source = source.slice(0, i) + source.slice(i + match[0].length, lineEnd < 0 ? undefined : lineEnd + 1) + (end ? rest.slice(end.index + end[0].length) : "");
			i--;
		}
		else if (/[;&|\n(){}]/.test(c)) { if (c === "&" && source[i - 1] === ">") continue; if (/[{}]/.test(c) && started) { word += c; continue; } endCommand(); }
		else if (/\s/.test(c)) endWord();
		else { word += c; started = true; }
	}
	endCommand();
	return commands;
}

function closing(source, open) {
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === "(") depth++;
		else if (source[i] === ")" && --depth === 0) return i;
	}
	return source.length;
}
const base = (word = "") => word.split("/").at(-1);

const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "time"]);
const WRAPPERS = { sudo: /^-[ugpCh]$/, env: /^-[uCS]$/, command: /^$/, builtin: /^$/, exec: /^-a$/, nohup: /^$/, nice: /^-n$/, ionice: /^-[cn]$/, timeout: /^-[ks]$/, xargs: /^-[IiLnPsaEd]$/, stdbuf: /^-[ioe]$/, setsid: /^$/ };

function unwrap(words) {
	let rest = [...words];
	for (;;) {
		while (rest.length && (KEYWORDS.has(rest[0]) || /^[A-Za-z_]\w*\+?=/.test(rest[0]))) rest.shift();
		const name = base(rest[0]);
		const takesValue = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
		if (!takesValue) return rest;
		rest.shift();
		while (rest[0]?.startsWith("-")) if (takesValue.test(rest.shift())) rest.shift();
		if (name === "timeout") rest.shift();
	}
}

const recursive = (args) => args.some((arg) => arg === "--recursive" || /^-[a-zA-Z]*[rR]/.test(arg) && !arg.startsWith("--"));

function gitDanger(args) {
	const rest = [...args];
	while (rest[0]?.startsWith("-")) if (/^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/.test(rest.shift())) rest.shift();
	const [sub, ...options] = rest;
	if (sub === "push" || sub === "send-pack") return "推送";
	if (sub === "subtree" && options.includes("push")) return "推送";
	if (sub === "clean" && !options.some((option) => /^-[a-zA-Z]*n|^--dry-run$/.test(option))) return "删除";
	if (sub === "branch" && options.some((option) => /^-[a-zA-Z]*D/.test(option) || option === "--delete")) return "删除";
	if (sub === "worktree" && options[0] === "remove") return "删除";
}

const API_VALUES = { X: "method", F: "field", f: "field", H: "", q: "", p: "", t: "", method: "method", field: "field", "raw-field": "field", input: "input", header: "", jq: "", preview: "", template: "", cache: "", hostname: "" };
const API_SWITCHES = /^(i|h|include|paginate|silent|slurp|verbose|help|allow-escape-sequences)$/;
/**
 * Whether `gh api` is known to only read. Reads its flags as gh does: short ones can be joined (`-iX PUT`, `-iXPUT`) and
 * take their value with or without `=`. What is not understood in full, such as a word from a variable, is no read.
 */
function ghApiReads(args) {
	const places = [], fields = [];
	let method, body = false, only = false;
	for (let i = 0; i < args.length; i++) {
		const word = args[i];
		if (!word || word.startsWith("$")) return false;
		if (only || word === "-" || !word.startsWith("-")) { places.push(word); continue; }
		if (word === "--") { only = true; continue; }
		const long = word.startsWith("--");
		let rest = word.slice(long ? 2 : 1);
		while (rest !== undefined) {
			const [, name, tail] = long ? /^([^=]*)(=.*)?$/s.exec(rest) : /^(.)(.*)$/s.exec(rest);
			if (API_SWITCHES.test(name)) { rest = long || !tail || tail.startsWith("=") ? undefined : tail; continue; }
			if (!Object.hasOwn(API_VALUES, name) || (name.length > 1) !== long) return false;
			const value = tail ? tail.replace(/^=/, "") : args[++i], kind = API_VALUES[name];
			if (value === undefined) return false;
			if (kind === "method") method = value.toUpperCase();
			if (kind === "field") { body = true; fields.push(value); }
			if (kind === "input") return false;
			rest = undefined;
		}
	}
	if (places.length !== 1) return false;
	if (/(^|\/)graphql\/?$/i.test(places[0])) {
		// Always sent as a POST. Only one query that stands there in full is known to read.
		const queries = fields.filter((field) => field.startsWith("query="));
		return queries.length === 1 && /^query=\s*(query\b|\{)/.test(queries[0]) && !fields.some((field) => /\bmutation\b|^operationName=/.test(field)) && (!method || method === "POST");
	}
	return method ? /^(GET|HEAD)$/.test(method) : !body;
}
const GH_READS = /^(view|list|ls|status|diff|checks|checkout|clone|download|watch|verify)$/;
/** Everything else gh can do, also through an alias or an extension, needs the user. */
function ghReads([group = "", action = "", ...rest]) {
	if (/^(--version|--help|-h|version|help|status|search|completion|co)$/.test(group)) return true;
	return group === "api" ? ghApiReads([action, ...rest].filter((_, i) => i || action || rest.length)) : /^[a-z]/.test(group) && (GH_READS.test(action) || /^(--help|-h)$/.test(action));
}
/** curl to GitHub's API with another method than a read, or with something to send. Short flags can be joined here too. */
function curlWrites(args) {
	if (!args.some((arg) => /\bapi\.github\.com\b/.test(arg))) return false;
	return args.some((arg, i) => {
		if (/^--(data|form|json|upload-file)/.test(arg)) return true;
		const method = /^--request(?:=(.*))?$/.exec(arg) ?? /^-[a-zA-Z#0-9]*?X=?(.*)$/.exec(arg);
		return method ? !/^(GET|HEAD)$/i.test(method[1] || args[i + 1] || "") : /^-[a-zA-Z#0-9]*[dFT]/.test(arg);
	});
}

/** "推送", "删除" or "对外发送" when the command needs the user's confirmation. */
export function danger(command) {
	for (const words of simpleCommands(command)) {
		const [first, ...args] = unwrap(words);
		const name = base(first);
		let found;
		if (name === "git") found = gitDanger(args);
		else if (name === "rm" && recursive(args)) found = "删除";
		else if (name === "find" && (args.includes("-delete") || args.some((arg, i) => /^-(exec|ok)(dir)?$/.test(arg) && base(args[i + 1]) === "rm" && recursive(args.slice(i + 2))))) found = "删除";
		else if (/^(npm|pnpm|yarn)$/.test(name) && args.includes("publish")) found = "对外发送";
		else if (name === "gh" && !ghReads(args) || name === "curl" && curlWrites(args)) found = "对外发送";
		else if (/^(ba|z|da)?sh$/.test(name)) { const at = args.findIndex((arg) => /^-[a-z]*c$/.test(arg)); if (at >= 0) found = danger(args[at + 1] ?? ""); }
		else if (name === "eval") found = danger(args.join(" "));
		if (found) return found;
	}
}

const GIT_READS = new Set(["status", "log", "diff", "show", "ls-remote", "ls-files", "ls-tree", "rev-parse", "rev-list", "describe", "blame", "grep", "cat-file", "for-each-ref", "show-ref", "merge-base", "shortlog", "name-rev", "version"]);

const inside = (path, dir) => path === dir || path.startsWith(dir + sep);

/**
 * Why a partner's command is refused: it would change main or a project's own checkout instead of the task branch.
 * Merging main into the task branch is fine.
 */
export function leavesTaskBranch(command, { base: main, worktree, projects, cwd = worktree }) {
	const only = main ? `只能改自己的任务分支。合入 ${main} 由用户来点` : "这个任务不属于项目，不能动项目里的分支";
	const path = (from, to) => resolve(from, to === "~" || to?.startsWith("~/") ? homedir() + to.slice(1) : to ?? homedir());
	const isMain = (name) => name === main || name === `refs/heads/${main}` || name === `heads/${main}`;
	let here = cwd;
	for (const words of simpleCommands(command)) {
		const [first, ...args] = unwrap(words), name = base(first);
		if (name === "cd" || name === "pushd") { here = path(here, args.find((arg) => !arg.startsWith("-"))); continue; }
		if (/^(ba|z|da)?sh$/.test(name)) {
			const at = args.findIndex((arg) => /^-[a-z]*c$/.test(arg)), inner = at >= 0 && leavesTaskBranch(args[at + 1] ?? "", { base: main, worktree, projects, cwd: here });
			if (inner) return inner;
		}
		if (name !== "git") continue;
		let dir = here;
		while (args[0]?.startsWith("-")) {
			const [option, value] = args.shift().split(/=(.*)/s);
			if (!/^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/.test(option)) continue;
			const given = value ?? args.shift();
			if (/^(-C|--git-dir|--work-tree)$/.test(option)) dir = path(dir, given);
		}
		const [sub, ...rest] = args, plain = rest.filter((arg) => !arg.startsWith("-"));
		if (!sub || GIT_READS.has(sub)) continue;
		if (!inside(dir, worktree) && projects.some((project) => inside(dir, project))) return only;
		if ((sub === "switch" || sub === "checkout") && isMain(plain[0]) && !rest.includes("--") && plain.length === 1) return only;
		if ((sub === "switch" || sub === "checkout") && rest.some((arg) => /^-[a-zA-Z]*[bBcC]$/.test(arg)) && isMain(plain[0])) return only;
		if (sub === "update-ref" && plain.some(isMain) && isMain(plain[0])) return only;
		if (sub === "branch" && rest.some((arg) => /^(-[a-zA-Z]*[fMmCc]|--force|--move|--copy)$/.test(arg)) && plain.some(isMain)) return only;
		if (sub === "fetch" && plain.some((arg) => isMain(arg.split(":")[1]))) return only;
	}
}

/** Why a schedule's check script is refused when it is created. The sandbox enforces it; this only explains it early. */
export function notACheck(script) {
	const what = danger(script);
	if (what) return `定时脚本不能${what}`;
	for (const words of simpleCommands(script)) {
		const [first, ...args] = unwrap(words), name = base(first);
		if (name === "pi-bot" || name === "herdr") return `定时脚本不能用 ${name}，合入和操作终端只能由用户来做`;
		if (/^(ba|z|da)?sh$/.test(name)) {
			const at = args.findIndex((arg) => /^-[a-z]*c$/.test(arg)), inner = at >= 0 && notACheck(args[at + 1] ?? "");
			if (inner) return inner;
		}
		if (name !== "git") continue;
		while (args[0]?.startsWith("-")) if (/^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/.test(args.shift())) args.shift();
		if (args.length && !GIT_READS.has(args[0])) return `定时脚本只能检查，不能用 git ${args[0]}。要看远端有没有更新，用 git ls-remote`;
	}
	if (/\b(bot|agents)\.sock\b/.test(script)) return "定时脚本不能连 bot 服务";
}

/** Why a command a partner offers as the project's check is not one. */
export function noRealCheck(command) {
	const what = danger(command);
	if (what) return `检查命令不能${what}`;
	const names = simpleCommands(command).map((words) => base(unwrap(words)[0]));
	if (names.every((name) => /^(true|:|echo|printf|exit|cd|set|export|sleep|ls|pwd)$/.test(name))) return "这条命令什么也没检查，永远会通过";
}

/** Environment that makes every `git push` fail, also from scripts and child programs. */
export const NO_PUSH_ENV = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "url.pi-bot-blocked://.pushInsteadOf", GIT_CONFIG_VALUE_0: "" };
