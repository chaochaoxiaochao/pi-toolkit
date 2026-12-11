import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { THINKING_LEVELS } from "./validation.ts";

const HerdrSubagentsTaskParams = Type.Object({
	name: Type.String({ minLength: 1, maxLength: 48, description: "Short task name shown in the pane and task list." }),
	prompt: Type.String({ minLength: 1, description: "Self-contained prompt for this task: state the subject, goal, source of truth (spec, issue, or user requirement), and scope. For reviews, pass the work, not your conclusion." }),
	agent: Type.String({ minLength: 1, description: "Persona name, use control list for available Personas." }),
	model: Type.Optional(Type.String({ minLength: 1, description: "User-requested model override as provider/id; otherwise omit." })),
	thinking: Type.Optional(StringEnum(THINKING_LEVELS, { description: "User-requested thinking-level override; otherwise omit." })),
}, { additionalProperties: false });

export const HerdrSubagentsParams = Type.Object({
	tasks: Type.Array(HerdrSubagentsTaskParams, { minItems: 1, description: "Ordered tasks to execute. Use one item for a single task; independent read-only tasks may run concurrently." }),
	label: Type.Optional(Type.String({ minLength: 1, maxLength: 48, description: "Short Herdr run-tab label." })),
	concurrency: Type.Optional(Type.Integer({ minimum: 1, description: "Maximum active Agents. Values above 1 require read-only Personas." })),
	background: Type.Optional(Type.Boolean({ description: "Return after durable acceptance; completion is delivered automatically. Only Personas declared read-only are accepted." })),
}, { additionalProperties: false });

export const HerdrSubagentsControlParams = Type.Object({
	action: StringEnum(["list", "status", "history", "cancel", "cleanup"] as const, { description: "Control operation: list Personas; history lists runs (limit, cursor); status, cancel, or cleanup one run (runId required). cleanup accepts only settled runs. Each action rejects fields it does not use." }),
	runId: Type.Optional(Type.String({ minLength: 1, description: "Durable run ID; required for status, cancel, and cleanup, and rejected otherwise." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, description: "History page size; default 10, maximum 50. History returns run metadata, not task summaries." })),
	cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 1024, description: "History nextCursor from a previous page; omit for the newest runs." })),
}, { additionalProperties: false });
