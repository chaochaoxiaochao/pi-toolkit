# Herdr Subagents 配置参考

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) · [用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.zh-CN.md)

示例：[`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json)。只把所需字段合并到 `~/.pi/agent/herdr-subagents.json`，不要直接覆盖原文件。

```json
{
  "exposure": "model-only",
  "maxConcurrency": 3,
  "defaultModel": "agy/gemini-4-neon",
  "defaultThinking": "high",
  "personas": {
    "reviewer": {
      "model": "openai-codex/gpt-6.3-astra",
      "thinking": "high",
      "packages": [
        "@maxiaochao/pi-openai-account-pool",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-acp",
        "pi-web-access"
      ],
      "extensions": [
        "rtk"
      ],
      "skills": [
        "web-browser",
        "prune-redundant-logic",
        "anti-slop-comments"
      ]
    },
    "worker": {
      "model": "claude-cage/claude-sonnet-5-6",
      "thinking": "medium",
      "packages": [
        "@maxiaochao/pi-openai-account-pool",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-acp",
        "pi-web-access",
        "@maxiaochao/pi-codex-edit"
      ],
      "extensions": [
        "rtk"
      ],
      "skills": [
        "web-browser"
      ]
    },
    "explorer": {
      "model": "claude-cage/claude-sonnet-5-6",
      "thinking": "medium",
      "packages": [
        "@maxiaochao/pi-openai-account-pool",
        "@maxiaochao/pi-claude-cage",
        "@maxiaochao/pi-acp",
        "pi-web-access"
      ],
      "extensions": [
        "rtk"
      ],
      "skills": [
        "web-browser"
      ]
    }
  }
}
```

示例启用 `model-only` 暴露模式，默认串行（`defaultConcurrency` 默认为 1），允许最多三个只读任务并行。`personas` 中列出的每个包、扩展和技能选择器都必须在父会话已安装并启用；未安装的可选项（如 `rtk`、`pi-web-access` 或独立选装的 provider 包）请按需删除。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `defaultConcurrency` | 1 | 请求未指定并发时使用，不超过上限。 |
| `maxConcurrency` | 4 | 只读任务的并发上限。写任务仍串行。 |
| `stalledWarningSeconds` | 300 | 任务停滞告警时间，不是终止时间。 |
| `abortGraceSeconds` | 30 | 子会话按 Esc 后允许人工接管的时间。 |
| `exposure` | Pi 默认 | 可选 `direct` 或 `model-only`。 |
| `defaultModel`、`defaultThinking` | 未设置 | 没有更具体选择时的默认值。 |
| `personas` | `{}` | 以 Persona 名称为键的覆盖项。 |

并发和秒数均为正整数。优先级由高到低：任务指定、项目 Persona、全局 Persona、Persona Markdown、默认配置。模型仍未指定时继承父会话。各资源列表独立覆盖，项目级的 `[]` 清空对应全局列表。用 `/herdr-subagents settings` 和 `/herdr-subagents agents` 检查生效值。

## 配置与 Persona

配置按 `项目 (.pi/herdr-subagents.json)` → `全局 (~/.pi/agent/herdr-subagents.json)` → 默认值合并（`exposure`、`defaultConcurrency`、`maxConcurrency`、`stalledWarningSeconds`、`abortGraceSeconds`、`defaultModel`、`defaultThinking`、`personas`）。自定义 Persona Markdown 放在 `.pi/herdr-subagents/agents/<name>.md` 或 `~/.pi/agent/herdr-subagents/agents/<name>.md`。

| 内置 Persona | 权限 | 用途 |
|---|---|---|
| `worker` | `write` | 前台串行、独立完成代码修改 |
| `explorer` | `read` | 只读代码调研，返回 `file:line` 证据 |
| `reviewer` | `read` | 独立审查 diff/设计，按严重度排序 |

### Parent Resource Loadouts（父资源装载契约）

父 Pi 安装目录是唯一资源权威——子 Agent 只接收绝对本地路径，不自行解析或拉取包：

- `packages`：父 Pi 已安装的精确包名（含嵌套包如 `@maxiaochao/pi-codex-edit`），整包附带所有已启用扩展、技能、提示词与主题；Provider 包（`@maxiaochao/pi-claude-cage`、`@maxiaochao/pi-acp`）须显式列出。
- `extensions`：单个已启用扩展（`<package-name>:<extension-id>` 或独立 ID）。
- `skills`：父 Pi 已生效的技能名（如 `web-browser`）。

选择器拒绝 `npm:`、`git:`、URL、版本号与文件路径；禁用或歧义选择器在创建分屏前失败。可通过 `/herdr-subagents agents` 查看已配置的 Persona 装载清单。子 Agent 还会继承父级信任决策（`--approve` / `--no-approve`），并自动附带响应 `pi.events` 上 `provider-instructions:extension-request` 的父级扩展。
