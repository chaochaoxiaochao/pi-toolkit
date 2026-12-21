import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentBeforeSettleEvent, ExtensionAPI, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";

export function writeAtomic(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const temporary = `${path}.tmp-${process.pid}`;
	writeFileSync(temporary, content, { encoding: "utf8", mode: 0o600 });
	renameSync(temporary, path);
}

export interface ReportAttempt {
	attemptId: string;
	reportPath: string;
	reminderPath: string;
}

export function readReport(attempt: Pick<ReportAttempt, "attemptId" | "reportPath">): Record<string, unknown> | undefined {
	if (!existsSync(attempt.reportPath)) return;
	const record = JSON.parse(readFileSync(attempt.reportPath, "utf8"));
	if (record?.attemptId !== attempt.attemptId) throw new Error("Invalid report attempt ID");
	return record;
}

// One writer per attempt. Publish the report last: readers may act on it immediately.
export function publishReport<T extends { attemptId: string }>(
	name: string, reportPath: string, report: T, result?: { path: string; content: string },
) {
	const existing = readReport({ attemptId: report.attemptId, reportPath });
	if (existing) {
		const { reportedAt, ...fields } = existing;
		if (JSON.stringify(fields) !== JSON.stringify(report) ||
			(result && (!existsSync(result.path) || readFileSync(result.path, "utf8") !== result.content))) {
			throw new Error(`Conflicting ${name} already exists for this task.`);
		}
		return { ...report, reportedAt };
	}
	if (result) writeAtomic(result.path, result.content);
	const saved = { ...report, reportedAt: new Date().toISOString() };
	writeAtomic(reportPath, `${JSON.stringify(saved, null, 2)}\n`);
	return saved;
}

export function registerAgentReport<P extends TSchema, D>(
	pi: ExtensionAPI, tool: ToolDefinition<P, D>, options: {
		attempt: () => ReportAttempt | undefined;
		validate: (record: Record<string, unknown>, path: string) => void;
		reminder: { customType: string; content: string };
		onMissing: (ctx: ExtensionContext) => void;
		onError: (ctx: ExtensionContext) => void;
	},
) {
	pi.registerTool({
		...tool,
		async execute(...args) {
			const result = await tool.execute(...args);
			return result.isError ? result : { ...result, terminate: true };
		},
	});
	pi.on("agent_before_settle", (event: AgentBeforeSettleEvent, ctx) => {
		const attempt = options.attempt();
		if (!attempt) return;
		const report = readReport(attempt);
		if (report) return options.validate(report, attempt.reportPath);
		if (event.outcome === "aborted") return;
		if (event.outcome === "error") return options.onError(ctx);
		// Claim before continuing so neither a new turn nor /reload renews the budget.
		mkdirSync(dirname(attempt.reminderPath), { recursive: true, mode: 0o700 });
		try {
			writeFileSync(attempt.reminderPath, new Date().toISOString(), { flag: "wx", mode: 0o600 });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			return options.onMissing(ctx);
		}
		return {
			entries: [...event.entries, { type: "custom_message" as const, ...options.reminder, display: true }],
			continue: true,
		};
	});
}
