# Claude Cage 配置参考

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md) · [用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.zh-CN.md)

示例：[`claude-cage.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json)。只把所需字段合并到 `~/.pi/agent/claude-cage.json`，不要直接覆盖原文件。

```json
{
  "executable": "/opt/example/cage",
  "config": "/etc/example/cage.json",
  "servicePath": "/example/guest-home/.local/share/pi-claude-cage/service.mjs"
}
```

**仅为模板，必须替换三个路径。** 文件必须且只能包含以下三个绝对路径，不要在 JSON 里使用 `~` 或环境变量。

| 字段 | 位置 | 填写内容 |
|---|---|---|
| `executable` | 宿主机 | 已安装的 Cage 可执行文件 |
| `config` | 宿主机 | 正在运行的虚拟机对应的 Cage 配置文件 |
| `servicePath` | 客机 | 客机上 `$HOME/.local/share/pi-claude-cage/service.mjs` 展开后的绝对路径 |

主目录以 Workbench 中的客机环境为准。依次执行 `/reload`、`/claude-cage-setup`、`/claude-cage-status`。配置解析只检查路径格式，不能证明虚拟机或可执行文件存在。
