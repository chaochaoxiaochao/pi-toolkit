import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { isAbsolute } from "node:path";
import { rubricItems } from "./judge.ts";

// Each interview answer lands in one of these sections or frontmatter fields; a missing one
// means the interview skipped a question, so the goal does not start.
export const GOAL_SECTIONS = ["Objective", "Done", "Off limits", "Report"] as const;
export const PUBLISH_VALUES = ["allowed", "forbidden"] as const;
export const GOAL_NAME = /^[a-z0-9][a-z0-9-]*$/;
export const DEFAULT_MAX_FAILURES = 3;

export const JUDGE_MODEL = /^[^/:\s]+\/\S+$/;
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export const isThinkingLevel = (value: unknown): value is ThinkingLevel => THINKING_LEVELS.some((level) => level === value);

export interface GoalFile {
	check: string;
	publish: (typeof PUBLISH_VALUES)[number];
	protect: string[];
	// Git repositories used for evidence changes in, relative to the goal root. A repository the
	// root repository ignores or nests needs its own entry.
	repos: string[];
	judge: string;
	judgeModel: string;
	judgeThinking?: ThinkingLevel;
	maxFailures: number;
	body: string;
}

function sectionText(body: string, title: string): string | undefined {
	const lines = body.split("\n");
	const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${title.toLowerCase()}`);
	if (start === -1) return undefined;
	const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
	return lines.slice(start + 1, end === -1 ? undefined : end).join("\n").trim();
}

export function parseGoalFile(text: string): GoalFile {
	let parsed: { frontmatter: Record<string, unknown>; body: string };
	try {
		parsed = parseFrontmatter(text);
	} catch (error) {
		throw new Error(`frontmatter is not valid YAML (${error instanceof Error ? error.message : String(error)})`);
	}
	const { frontmatter, body } = parsed;
	const problems: string[] = [];

	const check = typeof frontmatter.check === "string" ? frontmatter.check.trim() : "";
	if (!check) problems.push("frontmatter `check` must be a non-empty command");

	const publish = frontmatter.publish;
	if (!PUBLISH_VALUES.some((value) => value === publish)) problems.push("frontmatter `publish` must be `allowed` or `forbidden`");

	const rawProtect = frontmatter.protect ?? [];
	const protect = Array.isArray(rawProtect) && rawProtect.every((item) => typeof item === "string" && item.trim()) ? rawProtect.map((item: string) => item.trim()) : undefined;
	if (!protect) problems.push("frontmatter `protect` must be a list of paths");

	const rawRepos = frontmatter.repos ?? ["."];
	const repos = Array.isArray(rawRepos) && rawRepos.length > 0 && rawRepos.every((item) => typeof item === "string" && item.trim() && !isAbsolute(item.trim())) ? rawRepos.map((item: string) => item.trim()) : undefined;
	if (!repos) problems.push("frontmatter `repos` must be a non-empty list of paths relative to the goal root");

	const judge = typeof frontmatter.judge === "string" ? frontmatter.judge.trim() : "";
	if (rubricItems(judge).length === 0) problems.push("frontmatter `judge` must list at least one rubric item");

	const judgeModel = typeof frontmatter.judge_model === "string" ? frontmatter.judge_model.trim() : "";
	if (!JUDGE_MODEL.test(judgeModel)) problems.push("frontmatter `judge_model` must be `provider/model` of a tool-capable chat model");

	const judgeThinking = frontmatter.judge_thinking;
	if (judgeThinking !== undefined && !isThinkingLevel(judgeThinking)) problems.push(`frontmatter \`judge_thinking\` must be one of: ${THINKING_LEVELS.join(", ")}`);

	const maxFailures = frontmatter.max_failures ?? DEFAULT_MAX_FAILURES;
	if (!Number.isInteger(maxFailures) || (maxFailures as number) < 1) problems.push("frontmatter `max_failures` must be a positive integer");

	for (const title of GOAL_SECTIONS) {
		if (!sectionText(body, title)) problems.push(`section \`## ${title}\` is missing or empty`);
	}

	if (problems.length > 0) throw new Error(problems.join("; "));
	return { check, publish: publish as GoalFile["publish"], protect: protect as string[], repos: repos as string[], judge, judgeModel, judgeThinking: judgeThinking as ThinkingLevel | undefined, maxFailures: maxFailures as number, body };
}
