# 示例：一套本地开发配置

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md) · [使用指南](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md)

这套文件是脱敏后的完整 `~/.pi/agent/` 参考配置。请按你实际安装的包和工具按需合并，不要整目录覆盖。

| 示例文件 | 用途 | 配置说明 |
|---|---|---|
| [`settings.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/settings.json) | 深色主题、默认模型与思考等级、压缩与重试策略、提示开关、`codemode` 及安装包清单（含可选第三方包）。 | [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md) |
| [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json) | 让匹配的 GPT 模型使用补丁编辑。 | [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.zh-CN.md) |
| [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json) | `model-only` 暴露模式、只读任务最多并行三个，以及 `reviewer`/`worker`/`explorer` 三套 Persona 装载清单。 | [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.zh-CN.md) |
| [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) | 访谈推荐的评审模型（`openai-codex/gpt-6.3-astra`、`medium` 思考等级）。确认可用后再选，已有目标不会跟着改变。 | [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md) |
| [`models.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/models.json) | `openai-codex` 与 `claude-cage` 模型的上下文窗口和提示缓存覆写。 | [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md) |
| [`web-search.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/web-search.json) | 选装。默认立即启用联网搜索工具。 | [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md) |
| [`mcp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/mcp.json) | 选装。包含 `tldraw` 远程 MCP 和带占位路径的 `rea` 本地 stdio 模板。 | [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md) |
| [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json) | 选装。使用已登录的外部 CLI。只在可信工作区启用。 | [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.zh-CN.md) |
| [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json) | 选装。三个路径均为演示值，替换后再运行。 | [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.zh-CN.md) |

## 其他托管项与刻意省略项

- **托管指令**：执行 `pi install npm:@maxiaochao/pi-toolkit` 时会自动从仓库 `global/` 同步 `~/.pi/agent/AGENTS.md` 与 `~/.pi/agent/providers/*.md`，因此不在此目录重复存放。
- **可选第三方依赖**：`settings.json` 包含第三方包（`pi-web-access`、`@plannotator/pi-extension`、`pi-provider-volcengine-codingplan`），`herdr-subagents.json` 引用了可选的独立扩展 `rtk` 与 `pi-web-access`。未安装的包、扩展或技能请按需删除。
- **已排除的本机状态**：认证凭据（`auth.json`、`mcp-auth.json`、账号池）、`deviceId`、`extensionChangelogVersions`、工作区信任路径（`trust.json`）、私有服务商、历史会话与缓存均已移除。

## 如何试用

1. 备份原配置。先用 `pi install` 安装所需包，再把需要的字段合并到 `~/.pi/agent/` 下的同名文件，不复制认证数据。替换 `claude-cage.json` 与 `mcp.json` 中的占位路径，并把模型 ID 调整为你可用的服务商模型。重启 Pi。
2. 检查主题与默认配置。选择匹配的 GPT 模型后核对 `editor: apply_patch`。在 Herdr 中用 `/herdr-subagents settings` 和 `/herdr-subagents agents` 查看生效配置。若父会话未启用某扩展或包（如 `rtk` 或可选 provider 包），请去掉对应选择器。
3. 在临时仓库试用 [Goal 示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md)。示例使用公开模型 ID，不代表你一定有调用权限。换成你可用且支持工具的模型，运行前先检查脚本。
4. 集成异常时，只撤回该项改动，重新加载后复查。ACP 示例会固定跳过权限确认。虚拟机模板不会创建虚拟机。

## 验证范围

安装仓库依赖后，在仓库根目录执行以下命令。它使用临时目录和真实配置加载逻辑，不需要真实登录、付费调用或连接你的虚拟机。

```bash
node --experimental-strip-types tests/package-guides.mjs
```
