export type ReportPromptKind = "initial" | "resumed" | "followup"; // legacy kinds remain readable
export type ChildAccess = "read" | "write";

const TURN_INTRO: Record<ReportPromptKind, string> = {
	initial: "",
	resumed: "This is a resumed turn.",
	followup: "This is a new turn in the same logical task.",
};

function childPolicy(access: ChildAccess): string[] {
	return [
		"Work only on the delegated task. Do not delegate to another agent.",
		"Inspect the available project evidence before making claims.",
		access === "read"
			? "This is a read-only task. Do not modify project files. Use bash only for read-only commands. Do not create files, including temporary files, or write through output redirection or heredocs. Do not run commands that change state, such as installs, builds, or git add, commit, and checkout."
			: "You may modify project files when the delegated task requires it.",
	];
}

export function reportProtocolPrompt(
	systemPrompt: string,
	kind: ReportPromptKind = "initial",
	access: ChildAccess = "write",
): string {
	return [
		TURN_INTRO[kind],
		...childPolicy(access),
		"",
		systemPrompt.trim(),
		"",
		"Submit your final answer by calling the subagent_report tool.",
		"Put the complete final answer in result, a concise parent-facing paragraph in summary, and list any useful document paths.",
		"Use status=completed when the task is finished, or status=failed with error when it cannot be completed.",
		"Do not pause for parent input; make a reasonable assumption or report failed with the missing requirement.",
	].filter((line, index) => line || index > 1).join("\n").trim();
}

export function continuationSystemPrompt(originalPrompt: string | undefined, instruction: string, kind: Exclude<ReportPromptKind, "initial">): string {
	if (!originalPrompt?.trim()) return reportProtocolPrompt(instruction, kind);
	return [TURN_INTRO[kind], originalPrompt.trim(), "", instruction.trim()].join("\n").trim();
}
