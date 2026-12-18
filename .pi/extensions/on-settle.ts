// Runs .pi/hooks/on-stop.sh before Pi settles. Exit 2 sends the agent back once with the
// script's stderr; the script itself only acts when PI_LONG_RUN=true.
// An aborted run (Escape, SIGTERM) skips agent_before_settle, so this hook does not run then.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";

// check.sh runs the full test suite (about one minute) plus a first-time npm ci.
const HOOK_TIMEOUT_MS = 10 * 60 * 1000;

export default function (pi: ExtensionAPI) {
	pi.on("agent_before_settle", async (event, ctx) => {
		const script = join(ctx.cwd, ".pi", "hooks", "on-stop.sh");
		const previous = process.env.PI_PROJECT_DIR;
		// pi.exec inherits process.env; this is the only way to pass PI_PROJECT_DIR.
		process.env.PI_PROJECT_DIR = ctx.cwd;
		let result;
		try {
			result = await pi.exec("bash", [script], { cwd: ctx.cwd, timeout: HOOK_TIMEOUT_MS });
		} finally {
			if (previous === undefined) delete process.env.PI_PROJECT_DIR;
			else process.env.PI_PROJECT_DIR = previous;
		}

		if (result.code === 0) {
			const stdout = result.stdout.trim();
			if (stdout) {
				let message = stdout;
				try {
					message = JSON.parse(stdout).systemMessage ?? stdout;
				} catch {}
				ctx.ui.notify(`on-stop: ${message}`, "warning");
			}
			return;
		}

		if (result.code === 2) {
			return {
				entries: [...event.entries, {
					type: "custom_message",
					customType: "on-stop-hook",
					content: result.stderr.trim() || "on-stop.sh exited 2 without stderr",
					display: false,
				}],
				continue: true,
			};
		}

		const why = result.killed ? `timed out after ${HOOK_TIMEOUT_MS / 1000}s` : `exited ${result.code}`;
		ctx.ui.notify(`on-stop hook is broken (${why}): ${result.stderr.trim().slice(-500)}`, "error");
	});
}
