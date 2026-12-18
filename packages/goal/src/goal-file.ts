import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

// Each interview answer lands in one of these sections or frontmatter fields; a missing one
// means the interview skipped a question, so the goal does not start.
export const GOAL_SECTIONS = ["Objective", "Done", "Off limits", "Report"] as const;
export const PUBLISH_VALUES = ["allowed", "forbidden"] as const;
export const GOAL_NAME = /^[a-z0-9][a-z0-9-]*$/;

export interface GoalFile {
	check: string;
	publish: (typeof PUBLISH_VALUES)[number];
	protect: string[];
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

	for (const title of GOAL_SECTIONS) {
		if (!sectionText(body, title)) problems.push(`section \`## ${title}\` is missing or empty`);
	}

	if (problems.length > 0) throw new Error(problems.join("; "));
	return { check, publish: publish as GoalFile["publish"], protect: protect as string[], body };
}
