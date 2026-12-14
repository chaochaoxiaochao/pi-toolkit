import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { parseReport } from "../src/records.ts";
import { resultPathForAttemptId } from "../src/result-path.ts";
import { PARENT_PANE_ENV } from "../src/live-agent.ts";
import { attemptReportPath, attemptStatePath, requireAttemptId, type AttemptState } from "../src/attempts.ts";
import { loadSubagentConfiguration } from "../src/config.ts";
import { fileURLToPath } from "node:url";

const packageAgentsDir = fileURLToPath(new URL("../agents/", import.meta.url));

const RETURN_SHORTCUT = "alt+p";

async function returnToParent(pi: ExtensionAPI, ctx: { ui: { notify(message: string, type?: "info" | "warning" | "error"): void } }): Promise<void> {
	const parentPaneId = process.env[PARENT_PANE_ENV]?.trim();
	if (!parentPaneId) {
		ctx.ui.notify("Parent Agent pane is unavailable for this Subagent session.", "error");
		return;
	}
	const result = await pi.exec("herdr", ["agent", "focus", parentPaneId]);
	if (result.code !== 0) {
		ctx.ui.notify(`Could not return to the parent Agent: ${result.stderr.trim() || result.stdout.trim() || `Herdr exited ${result.code}`}`, "error");
	}
}

const ReportParams = Type.Object({
	status: StringEnum(["completed", "failed"] as const, { description: "Terminal task outcome. completed: the task is finished. failed: the task cannot be completed." }),
	summary: Type.String({ minLength: 1, description: "One concise paragraph for the parent agent." }),
	result: Type.String({ description: "Complete final result. Stored on disk and excluded from the parent context." }),
	documents: Type.Optional(Type.Array(Type.Object({
		path: Type.String({ minLength: 1, description: "Path to a document produced or consulted by this task." }),
		description: Type.String({ minLength: 1, description: "Short description of the document." }),
	}, { additionalProperties: false }))),
	error: Type.Optional(Type.String({ minLength: 1, description: "Failure detail when status is failed." })),
}, { additionalProperties: false });

function writeAtomic(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const temporary = `${path}.tmp-${process.pid}`;
	writeFileSync(temporary, content, { encoding: "utf8", mode: 0o600 });
	renameSync(temporary, path);
}

function saveReport(taskDirectory: string, attemptId: string, params: Static<typeof ReportParams>) {
	mkdirSync(taskDirectory, { recursive: true, mode: 0o700 });
	const resultPath = resultPathForAttemptId(taskDirectory, attemptId);
	const reportPath = attemptReportPath(taskDirectory, attemptId);
	const documents = (params.documents ?? []).map((document) => ({
		path: resolve(process.cwd(), document.path),
		description: document.description,
	}));
	if (!documents.some((document) => document.path === resultPath)) {
		documents.unshift({ path: resultPath, description: "Complete task result" });
	}
	const report = {
		attemptId,
		status: params.status,
		summary: params.summary,
		documents,
		...(params.error ? { error: params.error } : {}),
		reportedAt: new Date().toISOString(),
	};
	if (existsSync(reportPath)) {
		const existing = JSON.parse(readFileSync(reportPath, "utf8")) as Record<string, unknown>;
		const comparable = ({ reportedAt: _reportedAt, ...value }: Record<string, unknown>) => value;
		const sameReport = JSON.stringify(comparable(existing)) === JSON.stringify(comparable(report));
		const sameResult = existsSync(resultPath) && readFileSync(resultPath, "utf8") === params.result;
		if (!sameReport || !sameResult) throw new Error("Conflicting subagent_report already exists for this task.");
	} else {
		writeAtomic(resultPath, params.result);
		writeAtomic(reportPath, `${JSON.stringify(report, null, 2)}\n`);
	}
	return report;
}

function currentAttemptId(taskDirectory: string): string {
	const task = JSON.parse(readFileSync(resolve(taskDirectory, "task.json"), "utf8")) as { currentAttemptId?: unknown };
	return requireAttemptId(task.currentAttemptId);
}

function saveUnconfirmed(taskDirectory: string, attemptId: string, reason: string, sessionFile: string | undefined): void {
	saveReport(taskDirectory, attemptId, {
		status: "failed",
		summary: `${reason}: delegated result is unconfirmed; inspect the child session.`,
		result: `No terminal subagent_report was submitted. Diagnostic: ${reason}.\nThis does not establish whether the delegated work succeeded or failed.\nChild session: ${sessionFile ?? "unavailable"}\n`,
		error: reason,
		documents: sessionFile ? [{ path: sessionFile, description: "Child session with unconfirmed task results" }] : [],
	});
}

function writeAttemptState(taskDirectory: string, attemptId: string, state: AttemptState, diagnostic?: string): void {
	writeAtomic(attemptStatePath(taskDirectory, attemptId), `${JSON.stringify({
		attemptId,
		state,
		at: new Date().toISOString(),
		...(diagnostic ? { diagnostic } : {}),
	}, null, 2)}\n`);
}

function latestProviderError(messages: unknown[]): string | undefined {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (!message || typeof message !== "object" || Array.isArray(message)) continue;
		const record = message as Record<string, unknown>;
		if (record.role !== "assistant") continue;
		if (record.stopReason !== "error" || typeof record.errorMessage !== "string") return undefined;
		const diagnostic = record.errorMessage.replace(/[\x00-\x1f\x7f]/g, " ").trim();
		return diagnostic ? diagnostic.slice(0, 800) : undefined;
	}
	return undefined;
}

let herdrReportSeq = Date.now() * 1000;

function reportHerdrState(state: "working" | "blocked" | "idle", message?: string): void {
	const socketPath = process.env.HERDR_SOCKET_PATH;
	const paneId = process.env.HERDR_PANE_ID;
	if (process.env.HERDR_ENV !== "1" || !socketPath || !paneId) return;
	const endpoint = process.platform === "win32" ? `\\\\.\\pipe\\${socketPath}` : socketPath;
	const socket = net.createConnection(endpoint);
	socket.on("error", () => undefined);
	socket.on("connect", () => socket.end(`${JSON.stringify({ id: `herdr:subagent:${Date.now()}:${Math.random().toString(36).slice(2)}`, method: "pane.report_agent", params: { pane_id: paneId, source: "herdr:pi", agent: "pi", state, message, seq: ++herdrReportSeq } })}\n`));
}

export default function (pi: ExtensionAPI) {
	let activeAttemptId: string | undefined;
	let blockedCount = 0;
	let abortTimer: ReturnType<typeof setTimeout> | undefined;
	let providerDiagnostic: string | undefined;
	let waitingForInteraction = false;
	const clearAbortTimer = () => { if (abortTimer) clearTimeout(abortTimer); abortTimer = undefined; };
	pi.on("before_agent_start", async () => {
		clearAbortTimer(); // The user steered the child after Esc.
		const taskDirectory = process.env.PI_HERDR_SUBAGENTS_TASK_DIR?.trim();
		if (!taskDirectory) return;
		activeAttemptId = currentAttemptId(taskDirectory);
		providerDiagnostic = undefined;
		waitingForInteraction = false;
		writeAttemptState(taskDirectory, activeAttemptId, "working");
	});
	pi.on("agent_start", () => reportHerdrState("working"));
	pi.on("agent_end", (event) => {
		providerDiagnostic = latestProviderError(event.messages);
	});
	pi.on("agent_before_settle", (event, ctx) => {
		const taskDirectory = process.env.PI_HERDR_SUBAGENTS_TASK_DIR?.trim();
		if (!taskDirectory) return;
		const attemptId = activeAttemptId ?? currentAttemptId(taskDirectory);
		const reportPath = attemptReportPath(taskDirectory, attemptId);
		if (existsSync(reportPath)) {
			const report = parseReport(JSON.parse(readFileSync(reportPath, "utf8")), reportPath);
			if (report.attemptId !== attemptId || report.status === "blocked") throw new Error("Invalid terminal attempt report.");
			return; // A valid failed report is terminal too. Never ask for it again.
		}
		if (event.outcome === "completed") {
			const reminderPath = resolve(taskDirectory, "attempts", `${attemptId}.reminded`);
			mkdirSync(dirname(reminderPath), { recursive: true, mode: 0o700 });
			try {
				// Persist before continuing. Neither a new round nor /reload resets this budget.
				writeFileSync(reminderPath, new Date().toISOString(), { flag: "wx", mode: 0o600 });
				return {
					entries: [...event.entries, {
						type: "custom_message" as const,
						customType: "herdr-subagents-missing-report",
						content: "Do not redo the task. Submit the results you already have with subagent_report now. If you cannot confirm completion, report failed and explain what is unconfirmed.",
						display: true,
					}],
					continue: true,
				};
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			}
		}
		// Esc normally skips this boundary; if it lands mid-boundary, still let the user steer.
		if (event.outcome === "aborted") return;
		if (event.outcome === "error") {
			const diagnostic = providerDiagnostic ??
				"Provider request failed. Inspect the child session, correct the provider, and retry this task.";
			waitingForInteraction = true;
			providerDiagnostic = diagnostic;
			writeAttemptState(taskDirectory, attemptId, "waiting_interaction", diagnostic);
			reportHerdrState("blocked", diagnostic);
			return;
		}
		saveUnconfirmed(taskDirectory, attemptId, "missing_report", ctx.sessionManager.getSessionFile());
	});
	pi.on("agent_settled", (event, ctx) => {
		const taskDirectory = process.env.PI_HERDR_SUBAGENTS_TASK_DIR?.trim();
		if (event.aborted && taskDirectory && activeAttemptId) {
			// Esc skips before-settle. Give the user time to steer; if nothing starts a new
			// round within the grace period, close the attempt with an unconfirmed diagnostic.
			const attemptId = activeAttemptId;
			const sessionFile = ctx.sessionManager.getSessionFile();
			const graceMs = loadSubagentConfiguration(ctx.cwd, packageAgentsDir).settings.abortGraceSeconds * 1000;
			clearAbortTimer();
			abortTimer = setTimeout(() => {
				abortTimer = undefined;
				if (!existsSync(attemptReportPath(taskDirectory, attemptId))) saveUnconfirmed(taskDirectory, attemptId, "child_aborted", sessionFile);
			}, graceMs);
		}
		// Keep the interactive child alive at Pi's final automatic-work boundary.
		// The orchestrator settles each task from its atomic report. Once every task in
		// the run settles, it closes the owned tab immediately when unfocused or waits
		// for the user to leave it. Force-exiting here can interrupt TUI restoration.
		if (ctx?.isIdle?.() === true) {
			if (waitingForInteraction) reportHerdrState("blocked", providerDiagnostic);
			else reportHerdrState("idle");
		}
	});
	pi.events.on("herdr:blocked", (data: { active?: boolean; label?: string }) => {
		blockedCount = Math.max(0, blockedCount + (data?.active ? 1 : -1));
		if (waitingForInteraction) reportHerdrState("blocked", providerDiagnostic);
		else reportHerdrState(blockedCount > 0 ? "blocked" : "working", blockedCount > 0 ? data?.label : undefined);
	});
	pi.registerCommand("parent", {
		description: "Return focus to the parent Agent pane",
		async handler(_args, ctx) { await returnToParent(pi, ctx); },
	});
	pi.registerShortcut(RETURN_SHORTCUT, {
		description: "Return to parent Agent",
		async handler(ctx) { await returnToParent(pi, ctx); },
	});
	pi.on("session_shutdown", clearAbortTimer);
	pi.on("session_start", async (_event, ctx) => {
		// Remove the legacy hint on reload without touching editor/plugin status.
		ctx.ui.setStatus("herdr-subagents-parent", undefined);
	});
	function submit(taskDirectory: string, attemptId: string, params: Static<typeof ReportParams>) {
		const report = saveReport(taskDirectory, attemptId, params);
		waitingForInteraction = false;
		providerDiagnostic = undefined;
		writeAttemptState(taskDirectory, attemptId, "settled");
		return report;
	}
	// A native agent can expose this one tool over MCP without running a second Pi tool loop.
	pi.events.on("herdr:report-request", (request: { bind: (value: unknown) => void }) => {
		const directory = process.env.PI_HERDR_SUBAGENTS_TASK_DIR?.trim();
		const attempt = activeAttemptId;
		if (!directory || !attempt || !request?.bind) return;
		request.bind({
			parameters: ReportParams,
			submit(params: unknown) {
				if (activeAttemptId !== attempt || currentAttemptId(directory) !== attempt) throw new Error("Stale Herdr attempt");
				// MCP bypasses Pi's tool argument validation and requires failure details.
				if (!Value.Check(ReportParams, params) || !params.summary.trim()) throw new Error("Invalid subagent_report arguments");
				if (params.status === "failed" && !params.error?.trim()) throw new Error("A failed report needs an error");
				return submit(directory, attempt, params);
			},
		});
	});
	pi.registerTool({
		name: "subagent_report",
		label: "Subagent Report",
		description: "Finish this delegated task by saving its complete result and returning only a compact structured report to the parent.",
		parameters: ReportParams,
		renderCall(params, theme) {
			const resultBytes = Buffer.byteLength(params.result, "utf8");
			const size = resultBytes < 1024 ? `${resultBytes} B` : `${(resultBytes / 1024).toFixed(1)} KiB`;
			return new Text(`${theme.fg("toolTitle", theme.bold("subagent_report "))}${theme.fg(params.status === "completed" ? "success" : "error", params.status)}${theme.fg("dim", ` · ${size} saved to disk`)}`, 0, 0);
		},
		renderResult(result, { isPartial }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "Saving report..."), 0, 0);
			const report = result.details as { status?: string; summary?: string; documents?: Array<{ path?: string }> } | undefined;
			const resultPath = report?.documents?.[0]?.path;
			const status = report?.status ?? "saved";
			const summary = report?.summary?.replaceAll("\n", " ") ?? "Report saved.";
			return new Text(`${theme.fg(status === "completed" ? "success" : status === "failed" ? "error" : "accent", status)}${theme.fg("dim", ` · ${summary}${resultPath ? `\n${resultPath}` : ""}`)}`, 0, 0);
		},
		async execute(_toolCallId, params) {
			const taskDirectory = process.env.PI_HERDR_SUBAGENTS_TASK_DIR?.trim();
			if (!taskDirectory) throw new Error("PI_HERDR_SUBAGENTS_TASK_DIR is not set");
			const attemptId = activeAttemptId ?? currentAttemptId(taskDirectory);
			const report = submit(taskDirectory, attemptId, params);
			return {
				content: [{ type: "text" as const, text: `${params.status}: ${params.summary}` }],
				details: report,
				terminate: true,
			};
		},
	});
}
