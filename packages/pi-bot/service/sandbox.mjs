// Runs a schedule's check script. The bot's model writes these scripts and nobody confirms them, so they must not reach
// anything that carries the user's authority: the merge interface, the bot's own terminal, or a project's branches.
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { git } from "./git.mjs";
import { run } from "./run.mjs";

/** Places whose content runs or decides something later. A check may read them, not change them. */
const READ_ONLY = [".pi", ".config", ".local", ".ssh", ".gitconfig", ".profile", ".bashrc", ".bash_profile", ".bash_login", ".zshrc", ".zshenv", ".zprofile", ".zlogin"];

/** Arguments for bubblewrap: projects read-only; the bot's home, Herdr's sockets and the user's session bus out of sight. */
export function sandboxArgs({ projects, hidden, cwd, home = homedir() }) {
	const real = (path) => existsSync(path) ? [realpathSync(path)] : [];
	const args = ["--dev-bind", "/", "/", "--unshare-pid", "--unshare-ipc", "--proc", "/proc", "--die-with-parent", "--new-session"];
	for (const path of new Set([...READ_ONLY.map((name) => join(home, name)), ...projects].flatMap(real))) args.push("--ro-bind", path, path);
	const runtime = `/run/user/${process.getuid()}`;
	for (const path of new Set([...hidden, join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "herdr"), runtime, process.env.XDG_RUNTIME_DIR || runtime].flatMap(real))) args.push("--tmpfs", path);
	// A schedule without a project starts in an empty directory where the bot's own one used to be.
	args.push("--dir", cwd, "--chdir", cwd);
	return args;
}

export async function runCheckScript(script, { projects, hidden, cwd, env, timeoutMs }) {
	// A project can be a linked worktree whose branches live in another directory.
	const stores = await Promise.all(projects.map(async (dir) => resolve(dir, await git(dir, "rev-parse", "--git-common-dir"))));
	return run("bwrap", [...sandboxArgs({ projects: [...projects, ...stores], hidden, cwd }), "bash", "-c", script], { env, timeoutMs });
}

export const sandboxWorks = async () => (await run("bwrap", ["--dev-bind", "/", "/", "--unshare-pid", "--proc", "/proc", "true"], { timeoutMs: 10_000 })).code === 0;
export const NEEDS_SANDBOX = "这台电脑不能隔离定时脚本，所以不能用定时。请先安装 bubblewrap（例如 sudo apt install bubblewrap），再重启 bot 服务";
