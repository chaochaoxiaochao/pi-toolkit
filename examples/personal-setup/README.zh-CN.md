# 示例：一套本地开发配置

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md) · [使用指南](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md)

这些文件是可独立选用的示例，不是整套导入的用户目录。只选已安装功能对应的文件。前四项组成一套开发流程，后两项是可选集成，不装也能试用。

| 示例文件 | 用途 | 配置说明 |
|---|---|---|
| [`settings.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/settings.json) | 沿用深色主题，不改其他设置。 | [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.zh-CN.md) |
| [`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json) | 让匹配的 GPT 模型使用补丁编辑。 | [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.zh-CN.md) |
| [`herdr-subagents.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json) | 默认串行，只读任务最多并行三个；写任务启用 Codex Edit。 | [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.zh-CN.md) |
| [`goal.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/goal.json) | 访谈推荐的评审模型。确认可用后再选，已有目标不会跟着改变。 | [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/configuration.zh-CN.md) |
| [`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json) | 选装。使用已登录的外部 CLI。只在可信工作区启用。 | [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.zh-CN.md) |
| [`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json) | 选装。三个路径均为演示值，替换后再运行。 | [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.zh-CN.md) |

## 如何试用

1. 备份原配置。把需要的字段合并到 `~/.pi/agent/` 下的同名文件，保留其他设置，不复制认证数据。重启 Pi。
2. 检查主题。选择匹配的模型后核对 `editor: apply_patch`。在 Herdr 中用 `/herdr-subagents settings` 和 `/herdr-subagents agents` 查看配置。没启用 Codex Edit 时，去掉写任务的扩展选择器。
3. 在临时仓库试用 [Goal 示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/docs/usage.zh-CN.md)。示例使用公开模型 ID，不代表你一定有调用权限。换成你可用且支持工具的模型，运行前先检查脚本。
4. 集成异常时，只撤回该项改动，重新加载后复查。ACP 示例会固定跳过权限确认。虚拟机模板不会创建虚拟机。

## 验证范围

安装仓库依赖后，在仓库根目录执行以下命令。它使用临时目录和真实配置加载逻辑，不需要真实登录、付费调用或连接你的虚拟机。

```bash
node --experimental-strip-types tests/package-guides.mjs
```
