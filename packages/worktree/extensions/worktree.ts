import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { unlinkSync } from "node:fs";
import { SessionManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const CLI_PATH = fileURLToPath(new URL("../bin/pi-worktree", import.meta.url));
const PENDING_SWITCH_ARGUMENT = "__enter_worktree_pending__";
const ACP_REQUEST_EVENT = "worktree:acp-request";
const TOOL_NAME = "enter_worktree";
// Pi reloads extensions on switch. Only the replacement's API can set its model;
// withSession exposes the new session manager and registry, but not setModel.
const settersKey = Symbol.for("@maxiaochao/pi-worktree.modelSetters");
type ModelSetters = WeakMap<ExtensionContext["sessionManager"], ExtensionAPI["setModel"]>;
const modelSetters: ModelSetters = (globalThis as typeof globalThis & {
  [settersKey]?: ModelSetters;
})[settersKey] ??= new WeakMap();

function matchesModel(ctx: ExtensionContext, expected: ExtensionContext["model"]) {
  return ctx.model?.provider === expected?.provider && ctx.model?.id === expected?.id;
}

async function restoreModel(ctx: ExtensionContext, expected: NonNullable<ExtensionContext["model"]>) {
  const setModel = modelSetters.get(ctx.sessionManager);
  if (!setModel) return false;
  const initial = ctx.model;
  try {
    // Pi #8810: resume can see a stale auth snapshot even with a populated catalog.
    const { aborted, errors } = await ctx.modelRegistry.refresh({
      providers: [expected.provider], allowNetwork: false, signal: AbortSignal.timeout(10_000),
    });
    if (matchesModel(ctx, expected)) return true;
    if (aborted || errors.has(expected.provider) || !matchesModel(ctx, initial)) return false;
    const model = ctx.modelRegistry.find(expected.provider, expected.id);
    return !!model && await setModel(model) && matchesModel(ctx, expected);
  } catch {
    return false;
  }
}

const TOOL_DESCRIPTION =
  "Create or reuse an isolated git worktree from the current checkout. Call this tool alone. If a switch is scheduled, stop repository work until the conversation moves there automatically; if already active, continue in the current session.";
const TOOL_PARAMETERS = Type.Object({
  name: Type.String({ description: "Single-segment worktree and branch name" }),
  base: Type.Optional(Type.String({ description: "Optional git ref used only when creating a new branch" })),
});

/** Request emitted by Pi ACP on `pi.events`; see packages/acp/src/bridges.ts. */
interface AcpWorktreeRequest {
  onScheduled?: () => void;
  bind(tool: {
    name: string;
    description: string;
    parameters: typeof TOOL_PARAMETERS;
    call(params: { name: string; base?: string }, ctx: ExtensionContext): Promise<string>;
  }): void;
}

export interface WorktreeCreateResult {
  status: "created" | "attached" | "reused" | "already-active";
  path: string;
  branch: string;
  dirty: boolean;
}

export interface EnterWorktreeResult extends WorktreeCreateResult {
  switch: "scheduled" | "already-active";
}

const EnterWorktreeResultSchema = Type.Object({
  switch: Type.Union([Type.Literal("scheduled"), Type.Literal("already-active")]),
  status: Type.Union([
    Type.Literal("created"),
    Type.Literal("attached"),
    Type.Literal("reused"),
    Type.Literal("already-active"),
  ]),
  path: Type.String(),
  branch: Type.String(),
  dirty: Type.Boolean(),
});

function parseCommandArgs(input: string): { name: string; base?: string } {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  if (tokens[0] !== "start" || tokens.length < 2) {
    throw new Error("用法：/worktree start <name> [--base <ref>]");
  }

  const name = tokens[1];
  let base: string | undefined;
  for (let index = 2; index < tokens.length; index += 1) {
    if (tokens[index] !== "--base" || !tokens[index + 1] || base !== undefined) {
      throw new Error("用法：/worktree start <name> [--base <ref>]");
    }
    base = tokens[index + 1];
    index += 1;
  }
  return { name, base };
}

function parseCreateOutput(stdout: string): WorktreeCreateResult {
  const line = stdout.trim().split("\n").filter(Boolean).at(-1);
  if (!line) throw new Error("pi-worktree create 没有返回结果");
  const result = JSON.parse(line) as Partial<WorktreeCreateResult>;
  if (
    !["created", "attached", "reused", "already-active"].includes(String(result.status))
    || typeof result.path !== "string"
    || typeof result.branch !== "string"
    || typeof result.dirty !== "boolean"
  ) {
    throw new Error("pi-worktree create 返回了无效结果");
  }
  return result as WorktreeCreateResult;
}

async function createWorktree(
  pi: ExtensionAPI,
  cwd: string,
  name: string,
  base?: string,
  signal?: AbortSignal,
): Promise<WorktreeCreateResult> {
  const args = ["create", "--json"];
  if (base) args.push("--base", base);
  args.push(name);
  const result = await pi.exec(CLI_PATH, args, { cwd, signal });
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `pi-worktree create 失败（退出码 ${result.code}）`);
  }
  if (signal?.aborted) throw new Error("worktree 创建已取消");
  return parseCreateOutput(result.stdout);
}

export default function worktreeExtension(pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    modelSetters.set(ctx.sessionManager, model => pi.setModel(model));
  });

  let pendingSwitch: WorktreeCreateResult | undefined;
  let pendingDispatchScheduled = false;
  let transitionReserved = false;

  pi.on("agent_settled", event => {
    if (!pendingSwitch || pendingDispatchScheduled) return;
    if (event.aborted) {
      pendingSwitch = undefined;
      pendingDispatchScheduled = false;
      transitionReserved = false;
      return;
    }
    pendingDispatchScheduled = true;
    // AgentSession defers prompts submitted from agent_settled until the event
    // finishes. Command expansion then supplies a safe command context with
    // switchSession(), after the tool result is persisted and the run is idle.
    pi.sendUserMessage(`/worktree ${PENDING_SWITCH_ARGUMENT}`, {
      expandPromptTemplates: true,
    });
  });

  pi.registerCommand("worktree", {
    description: "创建或复用 worktree，并在当前界面切换过去",
    handler: async (input, ctx) => {
      const isPendingSwitch = input.trim() === PENDING_SWITCH_ARGUMENT;
      let created: WorktreeCreateResult;
      let targetSessionFile: string;
      try {
        if (!isPendingSwitch && transitionReserved) {
          ctx.ui.notify("Agent 正在切换 worktree，请等待切换完成后再执行 /worktree。", "warning");
          return;
        }
        if (!isPendingSwitch) transitionReserved = true;
        const requestedSwitch = isPendingSwitch ? pendingSwitch : undefined;
        if (isPendingSwitch && !requestedSwitch) {
          throw new Error("没有待处理的 Agent worktree 切换");
        }
        const sourceSessionFile = ctx.sessionManager.getSessionFile();
        if (!sourceSessionFile) {
          throw new Error("当前是临时会话；请启用 session 持久化后再切换 worktree");
        }

        await ctx.waitForIdle();
        if (requestedSwitch) {
          created = requestedSwitch;
        } else {
          const { name, base } = parseCommandArgs(input);
          created = await createWorktree(pi, ctx.cwd, name, base);
        }
        if (created.status === "already-active" || resolve(ctx.cwd) === resolve(created.path)) {
          if (isPendingSwitch) {
            pendingSwitch = undefined;
            pendingDispatchScheduled = false;
          }
          transitionReserved = false;
          ctx.ui.notify(`已经位于 worktree：${created.path}`, "info");
          return;
        }

        const sessionDir = ctx.sessionManager.usesDefaultSessionDir()
          ? undefined
          : ctx.sessionManager.getSessionDir();
        const target = SessionManager.forkFrom(sourceSessionFile, created.path, sessionDir);
        targetSessionFile = target.getSessionFile() ?? "";
        if (!targetSessionFile) throw new Error("无法为 worktree 创建持久会话");
      } catch (error) {
        if (isPendingSwitch) pendingSwitch = undefined;
        pendingDispatchScheduled = false;
        transitionReserved = false;
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
        return;
      }

      // Do not catch replacement errors here: switchSession may already have
      // invalidated this command context, so Pi must report such failures.
      let switched: { cancelled: boolean };
      const expected = ctx.model;
      try {
        switched = await ctx.switchSession(targetSessionFile, {
          withSession: async (next) => {
            if (!expected || !matchesModel(next, expected)) {
              const name = expected ? `${expected.provider}/${expected.id}` : "原模型";
              if (!expected || !await restoreModel(next, expected)) {
                next.ui.notify(`已进入 worktree：${created.path}。无法恢复 ${name}，已暂停自动续跑。请用 /model 选择模型后继续。`, "warning");
                return;
              }
              next.ui.notify(`已恢复原模型：${name}`, "info");
            }
            const dirtyNote = created.dirty ? "（已有未提交改动）" : "";
            await next.sendMessage({
              customType: "worktree-switch",
              content: `✓ 已进入 worktree：${created.path}\nBranch: ${created.branch}${dirtyNote}\n\n在worktree继续任务`,
              display: true,
              details: created,
            }, { triggerTurn: true, deliverAs: "followUp" });
          },
        });
      } catch (error) {
        pendingSwitch = undefined;
        pendingDispatchScheduled = false;
        transitionReserved = false;
        throw error;
      }
      pendingSwitch = undefined;
      pendingDispatchScheduled = false;
      transitionReserved = false;
      if (switched.cancelled) {
        try {
          unlinkSync(targetSessionFile);
        } catch (error) {
          ctx.ui.notify(`worktree 会话切换已取消，但无法清理派生会话：${error instanceof Error ? error.message : String(error)}`, "warning");
          return;
        }
        ctx.ui.notify("worktree 会话切换已取消", "warning");
      }
    },
  });

  // Shared by the Pi tool and the ACP bridge: create or reuse the target, then schedule the switch.
  async function enter(ctx: ExtensionContext, params: { name: string; base?: string }, signal?: AbortSignal): Promise<EnterWorktreeResult> {
    if (!ctx.sessionManager.getSessionFile()) {
      throw new Error("当前是临时会话，无法续接到 worktree");
    }
    if (transitionReserved) {
      const target = pendingSwitch ? `：${pendingSwitch.path}` : "";
      throw new Error(`已有 worktree 切换正在处理${target}`);
    }
    transitionReserved = true;

    let created: WorktreeCreateResult;
    try {
      created = await createWorktree(pi, ctx.cwd, params.name, params.base, signal);
      if (signal?.aborted) throw new Error("worktree 创建已取消");
    } catch (error) {
      transitionReserved = false;
      throw error;
    }
    const alreadyActive = created.status === "already-active" || resolve(ctx.cwd) === resolve(created.path);
    if (alreadyActive) transitionReserved = false;
    else pendingSwitch = created;
    return { switch: alreadyActive ? "already-active" : "scheduled", ...created };
  }

  function describe(result: EnterWorktreeResult) {
    const dirtyNote = result.dirty ? " 目标 worktree 已有未提交改动。" : "";
    return result.switch === "already-active"
      ? `已经位于 worktree：${result.path}.${dirtyNote} 无需切换，请在当前 session 继续任务。`
      : `Worktree ${result.status}: ${result.path}.${dirtyNote} 当前 Agent run 结束后会自动切换到该目录；不要继续调用仓库工具。`;
  }

  // Pi ACP asks for this before each AGY turn; replying exposes the tool to AGY over a loopback MCP bridge.
  // `onScheduled` lets ACP end the AGY turn so the switch can run after agent_settled.
  pi.events.on(ACP_REQUEST_EVENT, (request: AcpWorktreeRequest) => {
    request.bind({
      name: TOOL_NAME,
      description: TOOL_DESCRIPTION,
      parameters: TOOL_PARAMETERS,
      async call(params, ctx) {
        const result = await enter(ctx, params);
        if (result.switch === "scheduled") request.onScheduled?.();
        return describe(result);
      },
    });
  });

  pi.registerTool({
    name: TOOL_NAME,
    label: "Enter Worktree",
    exposure: "model-only",
    executionMode: "sequential",
    description: TOOL_DESCRIPTION,
    parameters: TOOL_PARAMETERS,
    outputSchema: EnterWorktreeResultSchema,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const result = await enter(ctx, params, signal);
      return {
        content: [{ type: "text", text: describe(result) }],
        details: result,
        structuredContent: result,
        terminate: result.switch === "scheduled",
      };
    },
  });
}
