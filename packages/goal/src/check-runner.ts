import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { dirname } from "node:path";
import { copyGoal, type CheckSource } from "./workspace.ts";

export interface CheckResult {
	status: "passed" | "failed" | "timed_out" | "aborted";
	stdout: string;
	stderr: string;
	code: number;
}

const KEEP_CHARS = 64 * 1024;
const FORCE_KILL_MS = 5000;
// Background descendants can hold the pipes open after the script exits.
const DRAIN_MS = 2000;

// Streams output to `log` as it arrives, so `tail -f` follows a long check; keeps only the end in memory.
export async function runCheck(check: string, cwd: string, log: string, signal?: AbortSignal, source?: CheckSource): Promise<CheckResult> {
	if (!source) return execute(check, cwd, log, signal);
	const copy = copyGoal(cwd, source, "run");
	try {
		// Support the original interview template without rewriting arbitrary shell commands.
		const command = check === `bash ${source.dir}/check.sh` ? 'bash "$GOAL_DIR/check.sh"' : check;
		return await execute(command, cwd, log, signal, copy);
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
}

function execute(check: string, cwd: string, log: string, signal?: AbortSignal, copy?: string): Promise<CheckResult> {
	mkdirSync(dirname(log), { recursive: true });
	const file = createWriteStream(log);
	file.write(`$ ${check}\n# cwd: ${cwd}\n# started: ${new Date().toISOString()}\n`);
	const group = process.platform !== "win32";
	const env = copy ? { ...process.env, GOAL_DIR: copy } : process.env;
	const child = spawn("bash", ["-c", check], { cwd, env, detached: group, stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	let killed = false;
	const send = (name: NodeJS.Signals) => {
		try {
			if (group && child.pid) process.kill(-child.pid, name);
			else child.kill(name);
		} catch {}
	};
	const kill = () => {
		if (killed) return;
		killed = true;
		send("SIGTERM");
		setTimeout(() => send("SIGKILL"), FORCE_KILL_MS).unref();
	};
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => { file.write(chunk); stdout = (stdout + chunk).slice(-KEEP_CHARS); });
	child.stderr.setEncoding("utf8").on("data", (chunk: string) => { file.write(chunk); stderr = (stderr + chunk).slice(-KEEP_CHARS); });
	if (signal?.aborted) kill();
	else signal?.addEventListener("abort", kill, { once: true });

	return new Promise((resolve) => {
		let done = false;
		const finish = (code: number) => {
			if (done) return;
			done = true;
			signal?.removeEventListener("abort", kill);
			child.stdout.destroy();
			child.stderr.destroy();
			// The script reserves 124 for a deadline it enforced (e.g. GNU timeout).
			const status = killed ? "aborted" : code === 124 ? "timed_out" : code === 0 ? "passed" : "failed";
			file.end(`\n# exit ${code}: ${status} ${new Date().toISOString()}\n`, () => resolve({ status, stdout, stderr, code }));
		};
		const exitCode = (code: number | null, name: NodeJS.Signals | null) => code ?? (name ? 128 + (constants.signals[name] ?? 0) : 1);
		child.on("error", (error) => { stderr += error.message; finish(1); });
		child.on("close", (code, name) => finish(exitCode(code, name)));
		child.on("exit", (code, name) => { setTimeout(() => finish(exitCode(code, name)), DRAIN_MS); });
	});
}
