# ACP 配置参考

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) · [用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.zh-CN.md)

示例：[`acp.json`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json)。只把所需字段合并到 `~/.pi/agent/acp.json`，不要直接覆盖原文件。

```json
{
  "agents": {
    "agy": {
      "adapter": "antigravity",
      "command": "agy",
      "args": [
        "acp"
      ]
    }
  }
}
```

**仅限可信工作区。** 即使设置了 `pi --no-approve`，适配器也会加入 `--dangerously-skip-permissions`；由 Pi Bot 看管时除外。不创建文件时默认配置一个名为 `agy` 的入口。

| 字段 | 含义 |
|---|---|
| `agents` | 文件存在时必填，值为对象。键以小写字母开头，后接小写字母、数字或连字符。 |
| `adapter` | 只接受 `antigravity`，也是默认值。 |
| `command` | 非空程序名或程序路径，默认 `agy`。 |
| `args` | 字符串数组，默认 `["acp"]`，不含程序名。适配器会统一处理权限参数。 |

不接受未知字段。修改后执行 `/reload`，用 `/model` 检查。首次显示的模型列表可能来自缓存。
