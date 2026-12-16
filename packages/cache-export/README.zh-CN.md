# Pi Cache Export

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-cache-export)](https://www.npmjs.com/package/@maxiaochao/pi-cache-export)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/package.json)

将当前或历史 Pi 会话导出为单文件离线 [Tau](https://github.com/huggingface/tau) 风格 HTML 缓存诊断看板（`/cache_export`），可视化命中率、掉命中原因与上下文分段。

**为什么做：** 终端日志里很难看出 Prompt Cache 为何突然失效、省了多少 Token；复用 Tau 的单文件看板设计，一条命令即可在本地浏览器打开交互式报表。

![Cache Export 离线 HTML 缓存诊断看板](docs/screenshot.png)

## 安装与更新

已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装，勿重复安装：

```bash
pi install npm:@maxiaochao/pi-cache-export
pi update npm:@maxiaochao/pi-cache-export
```

## 用法与演示

```text
/cache_export
/cache_export ./reports/cache.html
/cache_export --open
```

<details>
<summary>查看终端导出 → 看板浏览动图（GIF）</summary>

![终端执行 /cache_export --open 后弹出并浏览看板](docs/demo.gif)

</details>

- 相对路径基于当前会话 `cwd` 解析；`--open` 自动在默认浏览器打开。
- 默认聚焦最新上下文分段，下拉菜单可切至任意历史分段或 `All history`。

## 数据与证据边界

- **仅表述服务商/Pi 报告的 usage：** 命中率为 `cacheRead / (input + cacheRead + cacheWrite)`，非服务端实时探测。主请求与辅助调用（保活、压缩）严格分列。
- **Pi ACP（AGY）回合：** `api: "pi-acp"` 的消息使用 `acpTurnUsage`，即 AGY 在一个 Pi 回合内所有模型调用的累计值，因此一行是一个*回合*，不是单次模型请求。Fresh 取 `inputTokens`（未缓存），缓存读/写为独立计数，`thoughtTokens` 显示为 reasoning，不再加到 output。`usage.input` 只是上下文快照，绝不使用。缺少完整 `acpTurnUsage` 的回合会被略过并在提示中计数；缺少 `thoughtTokens` 时 reasoning 为 `Unknown`。回合行不参与未命中与连续区间分析，不推断前缀复用。
- **准确时间与非秘密记录：** 时间取自 `message.timestamp` 与 `durationMs`，不拿落盘间隔冒充空闲；仅记录白名单缓存参数，缺失项写 `Unknown`。
- `src/tau-assets.ts` 由上游 Tau 自动生成，请勿手改。

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/TESTING.md)。
