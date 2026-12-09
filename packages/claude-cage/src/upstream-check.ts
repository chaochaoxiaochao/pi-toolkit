import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const UPSTREAM_BLOCKED_LABEL = "claude-cage-upstream-blocked";
const ISSUES_URL = `https://api.github.com/repos/chaochaoxiaochao/pi-toolkit/issues?state=open&per_page=5&labels=${UPSTREAM_BLOCKED_LABEL}`;
const CACHE_FILE = "claude-cage-upstream-check.json";
const CACHE_MS = 6 * 60 * 60_000;
const TIMEOUT_MS = 3_000;

export type BlockedUpstream = { number: number; title: string; url: string };

function issueFrom(value: unknown): BlockedUpstream | undefined {
	if (value === null || typeof value !== "object" || "pull_request" in value) return;
	const { number, title, html_url: url } = value as Record<string, unknown>;
	if (!Number.isSafeInteger(number) || typeof title !== "string" || typeof url !== "string" ||
		!url.startsWith("https://github.com/chaochaoxiaochao/pi-toolkit/issues/")) return;
	return { number: number as number, title: title.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 160), url };
}

function readCache(path: string, now: number): { issue: BlockedUpstream | null } | undefined {
	try {
		const data = JSON.parse(readFileSync(path, "utf8"));
		if (typeof data?.checkedAt !== "number" || now - data.checkedAt < 0 || now - data.checkedAt >= CACHE_MS) return;
		return { issue: data.issue === null ? null : issueFrom({ ...data.issue, html_url: data.issue?.url }) ?? null };
	} catch {
		return;
	}
}

function writeCache(path: string, now: number, issue: BlockedUpstream | null) {
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temp, JSON.stringify({ checkedAt: now, issue }), { mode: 0o600, flag: "wx" });
		renameSync(temp, path);
	} catch {
		// The next startup checks again.
	} finally {
		rmSync(temp, { force: true });
	}
}

/**
 * Reports an open Issue in which the upstream sync workflow recorded a
 * pi-claude-code change that failed this package's checks. Offline, rate-limited,
 * or malformed answers report nothing.
 */
export async function blockedUpstream(agentDir: string, options: { fetch?: typeof fetch; now?: number } = {}) {
	const now = options.now ?? Date.now();
	const path = join(agentDir, CACHE_FILE);
	const cached = readCache(path, now);
	if (cached) return cached.issue ?? undefined;
	try {
		const response = await (options.fetch ?? fetch)(ISSUES_URL, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "pi-claude-cage" },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!response.ok) return;
		const body: unknown = await response.json();
		if (!Array.isArray(body)) return;
		const issue = body.map(issueFrom).find((entry) => entry !== undefined) ?? null;
		writeCache(path, now, issue);
		return issue ?? undefined;
	} catch {
		return;
	}
}
