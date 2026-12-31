// The projects the bot may work in: a list the user keeps, never a search of the computer.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { git } from "./git.mjs";
import { refuse } from "./rpc.mjs";

const inside = (path, dir) => path.startsWith(dir + sep);
export const expand = (path) => resolve(homedir(), path === "~" || path.startsWith("~/") ? `.${path.slice(1)}` : path);

/**
 * True when the user looks after this repository: nothing is shared, or a good part of the latest commits are theirs.
 * Only there may a partner add files the user did not ask for.
 */
export async function isOwn(dir) {
	const ask = (...args) => git(dir, ...args).catch(() => "");
	if (!(await ask("remote"))) return true;
	const email = await ask("config", "user.email");
	const authors = (await ask("log", "-100", "--format=%ae")).split("\n").filter(Boolean);
	return !!email && authors.filter((author) => author === email).length >= authors.length / 5;
}

/** Where a new project goes when the user names no place: next to most of the others. */
export function usualPlace(dirs) {
	const count = new Map();
	for (const dir of dirs) count.set(dirname(dir), (count.get(dirname(dir)) ?? 0) + 1);
	return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? join(homedir(), "projects");
}

/** Starts an empty repository with one commit, so that a task branch has something to begin from. */
export async function createProject(dir) {
	if (!inside(dir, homedir()) || dir.slice(homedir().length + 1).split(sep).some((part) => part.startsWith("."))) throw refuse(`新项目要放在 ${homedir()} 里，而且不能在隐藏目录里`);
	if (existsSync(join(dir, ".git"))) return; // made by an earlier try
	if (existsSync(dir) && readdirSync(dir).length) throw refuse(`${dir} 已经有内容，又不是 Git 仓库。先问用户怎么处理`);
	mkdirSync(dir, { recursive: true });
	await git(dir, "init", "--quiet", "-b", "main");
	writeFileSync(join(dir, "README.md"), `# ${basename(dir)}\n`);
	await git(dir, "add", "README.md");
	await git(dir, "commit", "--quiet", "-m", "chore: start project");
}

/** Repositories of their own below a worktree that Git does not track there, such as a multi-repository workspace. */
export function nestedRepositories(root, depth = 6) {
	const found = [];
	const look = (dir, left) => {
		let items;
		try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
		if (dir !== root && items.some((item) => item.name === ".git")) return void found.push(dir);
		if (left) for (const item of items) if (item.isDirectory() && ![".git", ".repo", ".pi", "node_modules"].includes(item.name)) look(join(dir, item.name), left - 1);
	};
	look(root, depth);
	return found;
}

/** What was done in those repositories since `since` (milliseconds): [{ path, branch, from, to, commits, dirty, pushed }]. */
export async function nestedWork(root, since) {
	const work = [];
	for (const dir of nestedRepositories(root)) {
		const ask = (...args) => git(dir, ...args).catch(() => "");
		const dirty = await ask("status", "--porcelain", "--untracked-files=no"), email = await ask("config", "user.email");
		const commits = (await ask("rev-list", `--since=${Math.floor(since / 1000)}`, ...(email ? ["--fixed-strings", `--author=<${email}>`] : []), "HEAD")).split("\n").filter(Boolean);
		if (!commits.length && !dirty) continue;
		const to = await ask("rev-parse", "HEAD"), first = commits.at(-1);
		work.push({
			path: dir.slice(root.length + 1), branch: await ask("branch", "--show-current"), commits: commits.length, dirty: !!dirty, to,
			from: first ? await ask("rev-parse", "--verify", "--quiet", `${first}^`) || null : to, pushed: !(await ask("rev-list", "HEAD", "--not", "--remotes")),
		});
	}
	return work;
}
