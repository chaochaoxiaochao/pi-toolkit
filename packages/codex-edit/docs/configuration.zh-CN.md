# Codex Edit 配置参考

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md) · [用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.zh-CN.md)

示例：[`codex-edit.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json)。只把所需字段合并到 `~/.pi/agent/codex-edit.json`，不要直接覆盖原文件。

```json
{
  "enabled": true,
  "models": [
    "gpt-*"
  ]
}
```

用户配置按字段覆盖内置默认值。修改后执行 `/reload`。

| 字段 | 默认值 | 作用 |
|---|---|---|
| `enabled` | `true` | 设为 `false` 保留原生编辑工具。 |
| `models` | `["gpt-5.6-*"]` | 整体替换匹配列表。匹配不带服务商的完整模型 ID，只有 `*` 是通配符。空列表不匹配任何模型。 |

示例把范围放宽到 `gpt-*`。仅支持 `openai-responses` 和 `openai-codex-responses` 两种 API。切换模型后检查底栏。

## 在 Herdr 子会话中启用

在 **Herdr Subagents** 中按 Persona 显式开启（`~/.pi/agent/herdr-subagents.json`）：

```json
{ "personas": { "worker": { "extensions": ["@maxiaochao/pi-codex-edit:codex-edit"] } } }
```
