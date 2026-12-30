import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";

const KEEP = 256 * 1024;

// Runs one command in its own process group, so a timeout also ends what it started.
export function run(file, args, { cwd, env, timeoutMs = 60_000, log } = {}) {
	return new Promise((resolve) => {
		const child = spawn(file, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
		const sink = log ? createWriteStream(log, { mode: 0o600 }) : undefined;
		let stdout = "", stderr = "", timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try { process.kill(-child.pid, "SIGKILL"); } catch {}
		}, timeoutMs);
		child.stdout.setEncoding("utf8").on("data", (data) => { stdout = (stdout + data).slice(-KEEP); sink?.write(data); });
		child.stderr.setEncoding("utf8").on("data", (data) => { stderr = (stderr + data).slice(-KEEP); sink?.write(data); });
		let done = false;
		const finish = (code) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			child.stdout.destroy();
			child.stderr.destroy();
			sink?.end();
			resolve({ code, stdout, stderr, timedOut });
		};
		child.on("error", (error) => { stderr += error.message; finish(127); });
		child.on("close", (code) => finish(code ?? 1));
		// A background process it left behind can keep the pipes open.
		child.on("exit", (code) => setTimeout(() => finish(code ?? 1), 1000));
	});
}
