// Keeps commands from changing projects or using the user's authority: schedule scripts, which the bot's model writes and
// nobody confirms, and the shell of read-only partners. Neither may reach the merge interface, a terminal or a branch.
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "./run.mjs";

/** Places whose content runs or decides something later. A check may read them, not change them. */
const READ_ONLY = [".pi", ".config", ".local", ".ssh", ".gitconfig", ".profile", ".bashrc", ".bash_profile", ".bash_login", ".zshrc", ".zshenv", ".zprofile", ".zlogin"];

/**
 * Arguments for bubblewrap. `readOnly` directories cannot be changed. The `hidden` ones, Herdr's sockets and the user's
 * session bus are out of sight. `shown` is a directory inside a hidden one that stays visible, read-only.
 */
export function sandboxArgs({ readOnly, hidden, cwd, shown, home = homedir() }) {
	const real = (path) => existsSync(path) ? [realpathSync(path)] : [];
	const args = ["--dev-bind", "/", "/", "--unshare-pid", "--unshare-ipc", "--proc", "/proc", "--die-with-parent", "--new-session"];
	for (const path of new Set([...READ_ONLY.map((name) => join(home, name)), ...readOnly].flatMap(real))) args.push("--ro-bind", path, path);
	const runtime = `/run/user/${process.getuid()}`;
	for (const path of new Set([...hidden, join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "herdr"), runtime, process.env.XDG_RUNTIME_DIR || runtime].flatMap(real))) args.push("--tmpfs", path);
	// A schedule without a project starts in an empty directory where the bot's own one used to be.
	args.push(...(shown ? ["--ro-bind", shown, shown] : ["--dir", cwd]), "--chdir", cwd);
	return args;
}

export const runCheckScript = (script, { env, timeoutMs, ...places }) => run("bwrap", [...sandboxArgs(places), "bash", "-c", script], { env, timeoutMs });

const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
/** The same command as one shell line, for a shell tool that a read-only partner calls. */
export const sandboxedCommand = (args, command) => ["bwrap", ...args, "bash", "-c", command].map(quote).join(" ");

export const sandboxWorks = async () => (await run("bwrap", ["--dev-bind", "/", "/", "--unshare-pid", "--proc", "/proc", "true"], { timeoutMs: 10_000 })).code === 0;
export const NEEDS_SANDBOX = "这台电脑不能隔离定时脚本，所以不能用定时。请先安装 bubblewrap（例如 sudo apt install bubblewrap），再重启 bot 服务";
