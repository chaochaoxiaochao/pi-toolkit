import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const DIFF_CHARS = 40_000;
const FILE_CHARS = 20_000;
const TOTAL_FILE_CHARS = 120_000;
// A rubric item holds only when the decision model is confident it does; goal.json and the goal file can change it.
export const DEFAULT_PASS_PROBABILITY = 0.9;

type Exec = (command: string, args: string[], cwd: string) => Promise<{ code: number; stdout: string }>;

export interface EvidenceRepo {
	// Top level of the repository.
	dir: string;
	// Its path relative to the goal root, `.` for the root itself; prefixes every path shown.
	label: string;
	base: string;
}

const clip = (text: string, limit: number) => text.length > limit ? `${text.slice(0, limit)}\n…[truncated]` : text;

// Evidence is everything that changed since the goal started, in every listed repository: the diff
// of tracked files (committed or not) and the current content of changed and new files.
export async function collectEvidence(exec: Exec, repos: EvidenceRepo[]): Promise<string> {
	const diffs: string[] = [];
	const files: string[] = [];
	let budget = TOTAL_FILE_CHARS;
	for (const repo of repos) {
		const git = async (...args: string[]) => {
			const result = await exec("git", args, repo.dir);
			if (result.code !== 0) throw new Error(`git ${args.join(" ")} in ${repo.label} exited ${result.code}`);
			return result.stdout;
		};
		const prefix = repo.label === "." ? "" : `${repo.label}/`;
		diffs.push(await git("diff", `--src-prefix=a/${prefix}`, `--dst-prefix=b/${prefix}`, repo.base));
		const names = [...new Set([
			...(await git("diff", "--name-only", repo.base)).split("\n"),
			...(await git("ls-files", "--others", "--exclude-standard")).split("\n"),
		].filter(Boolean))];
		for (const name of names) {
			const shownName = `${prefix}${name}`;
			if (name.endsWith("/")) { files.push(`### ${shownName}\n(a nested repository; its changes are shown only when the goal lists it under repos)`); continue; }
			let content: string;
			try {
				content = readFileSync(resolve(repo.dir, name), "utf8");
			} catch {
				files.push(`### ${shownName}\n(deleted)`);
				continue;
			}
			if (content.includes("\0")) { files.push(`### ${shownName}\n(binary)`); continue; }
			if (budget <= 0) { files.push(`### ${shownName}\n(omitted: evidence limit reached)`); continue; }
			const shown = clip(content, Math.min(FILE_CHARS, budget));
			budget -= shown.length;
			files.push(`### ${shownName}\n${shown}`);
		}
	}
	const diff = diffs.filter(Boolean).join("\n");
	return [`## Diff since the goal started\n${clip(diff, DIFF_CHARS) || "(no changes)"}`, `## Changed and new files\n${files.join("\n\n") || "(none)"}`].join("\n\n");
}

export function rubricItems(rubric: string): string[] {
	return rubric.split("\n").map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim()).filter(Boolean);
}

export function classifierQuestions(items: string[]) {
	return Object.fromEntries(items.map((item, index) => [`item_${index + 1}`, {
		type: "bool" as const,
		instructions: `Judge only from state.evidence, which shows every change since the goal started. Does the change meet this rubric item: ${item}`,
		criteria: { true: "The evidence shows the item is met", false: "The item is not met, or the evidence does not show it" },
	}]));
}

export function classifierVerdict(items: string[], answers: Record<string, { type: string; probability?: number }>, passProbability = DEFAULT_PASS_PROBABILITY): { pass: boolean; reason: string } {
	const scored = items.map((item, index) => ({ item, probability: answers[`item_${index + 1}`]?.probability }));
	const failed = scored.filter(({ probability }) => typeof probability !== "number" || probability < passProbability);
	if (failed.length === 0) return { pass: true, reason: "every rubric item holds" };
	return { pass: false, reason: `rubric items not met (each needs p >= ${passProbability}):\n${failed.map(({ item, probability }) => `- ${item} (p=${typeof probability === "number" ? probability.toFixed(2) : "no answer"})`).join("\n")}` };
}
