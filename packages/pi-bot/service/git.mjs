import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { run } from "./run.mjs";

export class GitError extends Error {}

export async function git(cwd, ...args) {
	const result = await run("git", ["-C", cwd, ...args], { timeoutMs: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", LC_ALL: "C.UTF-8" } });
	if (result.code !== 0) throw new GitError((result.stderr || result.stdout).trim().slice(0, 2000) || `git ${args[0]} exited ${result.code}`);
	return result.stdout.trimEnd();
}
const ok = (cwd, ...args) => git(cwd, ...args).then(() => true, (error) => { if (error instanceof GitError) return false; throw error; });

export const head = (cwd, ref = "HEAD") => git(cwd, "rev-parse", "--verify", `${ref}^{commit}`);
export const isAncestor = (cwd, older, newer) => ok(cwd, "merge-base", "--is-ancestor", older, newer);

export async function openRepository(dir) {
	const root = realpathSync(await git(dir, "rev-parse", "--show-toplevel"));
	// Linked worktrees and repeated registrations share one store, and with it one main branch.
	const store = realpathSync(resolve(root, await git(root, "rev-parse", "--git-common-dir")));
	for (const base of ["main", "master"]) if (await ok(root, "show-ref", "--verify", "--quiet", `refs/heads/${base}`)) return { root, store, base };
	return { root, store, base: await git(root, "symbolic-ref", "--short", "HEAD") };
}

export async function addWorktree(repo, path, branch, base) {
	const exists = await ok(repo, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`);
	await git(repo, "worktree", "prune");
	await git(repo, "worktree", "add", "--quiet", ...(exists ? [path, branch] : ["-b", branch, path, base]));
}

/** Removes a clean worktree. Git refuses when it still has files of its own, and then it stays. */
export const removeWorktree = (repo, path) => ok(repo, "worktree", "remove", path);

export async function numstat(cwd, from, to) {
	const lines = (await git(cwd, "diff", "--numstat", `${from}...${to}`)).split("\n").filter(Boolean);
	const sum = (column) => lines.reduce((total, line) => total + (Number(line.split("\t")[column]) || 0), 0);
	return { files: lines.length, added: sum(0), removed: sum(1) };
}

export const trackedChanges = (cwd) => git(cwd, "status", "--porcelain", "--untracked-files=no");
/** Everything not committed, new files included. Ignored files do not count. */
export const uncommitted = (cwd) => git(cwd, "status", "--porcelain", "--untracked-files=normal");
/** New files and directories Git does not know, as "name" or "directory/". */
export const untracked = async (cwd) => (await uncommitted(cwd)).split("\n").filter((line) => line.startsWith("?? ")).map((line) => line.slice(3));

/** The checkout that has `branch` checked out, if any. */
export async function checkoutOf(repo, branch) {
	for (const block of (await git(repo, "worktree", "list", "--porcelain")).split("\n\n")) {
		const lines = block.split("\n");
		if (lines.includes(`branch refs/heads/${branch}`)) return lines[0].slice("worktree ".length);
	}
}

/** The checkout where the user is rebasing `branch`. Git shows it as detached, and finishing the rebase overwrites the branch. */
export function rebasing(store, branch) {
	const linked = join(store, "worktrees");
	const places = [store, ...(existsSync(linked) ? readdirSync(linked).map((name) => join(linked, name)) : [])];
	return places.some((place) => ["rebase-merge", "rebase-apply"].some((kind) => {
		const file = join(place, kind, "head-name");
		return existsSync(file) && readFileSync(file, "utf8").trim() === `refs/heads/${branch}`;
	}));
}

/** Merges the latest base into the task branch. Returns the conflicting files, or undefined when it merged. */
export async function mergeBase(worktree, base) {
	const failure = await git(worktree, "merge", "--no-edit", base).then(() => undefined, (error) => error);
	if (!failure) return;
	const files = (await git(worktree, "diff", "--name-only", "--diff-filter=U")).split("\n").filter(Boolean);
	await git(worktree, "merge", "--abort").catch(() => {});
	if (files.length === 0) throw failure;
	return files;
}

/**
 * Fast-forwards base to the checked commit. `ready` is asked last, right before the branch changes; when it says no, nothing
 * happens. Returns "merged", "refused", or "moved" when base moved since it was merged into the branch.
 */
export async function fastForward(repo, base, to, ready) {
	const from = await head(repo, base);
	if (!(await isAncestor(repo, from, to))) return "moved";
	const checkout = await checkoutOf(repo, base);
	if (!(await ready(checkout))) return "refused";
	if (checkout) await git(checkout, "merge", "--quiet", "--ff-only", to);
	else await git(repo, "update-ref", `refs/heads/${base}`, to, from);
	return "merged";
}
