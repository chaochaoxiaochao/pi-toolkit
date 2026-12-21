# Cache Export 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md)

## 跟着做

在同一会话连续问两个相关问题，执行 `/cache_export ./reports/cache.html`，在本地打开报告。先对比同一上下文段中的两次主请求，再切到 **All history**，检查未命中是否恰好发生在压缩或切换模型之后。仅凭低命中率不能确定原因。

```text
/cache_export
/cache_export ./reports/cache.html
/cache_export --open
```

- 相对路径基于当前会话 `cwd` 解析；`--open` 自动在默认浏览器打开。
- 默认聚焦最新上下文分段，下拉菜单可切至任意历史分段或 `All history`。

## 数据与证据边界

- **仅表述服务商/Pi 报告的 usage：** 命中率为 `cacheRead / (input + cacheRead + cacheWrite)`，非服务端实时探测。主请求与辅助调用（保活、压缩）严格分列。
- **Pi ACP（AGY）回合：** `api: "pi-acp"` 的消息使用 `acpTurnUsage`，即 AGY 在一个 Pi 回合内所有模型调用的累计值，因此一行是一个*回合*，不是单次模型请求。Fresh 取 `inputTokens`（未缓存），缓存读/写为独立计数，`thoughtTokens` 显示为 reasoning，不再加到 output。`usage.input` 只是上下文快照，绝不使用。缺少完整 `acpTurnUsage` 的回合会被略过并在提示中计数；缺少 `thoughtTokens` 时 reasoning 为 `Unknown`。回合行不参与未命中与连续区间分析，不推断前缀复用。
- **准确时间与非秘密记录：** 时间取自 `message.timestamp` 与 `durationMs`，不拿落盘间隔冒充空闲；仅记录白名单缓存参数，缺失项写 `Unknown`。
- `src/tau-assets.ts` 由上游 Tau 自动生成，请勿手改。

## 常见问题

无需专用配置。默认写到 `~/.cache/pi-cache-dashboard/`。自定义路径请避开空格，并使用新文件名以免覆盖。自动打开失败时按提示路径手动打开。没有用量数据时等一次带用量的回复。分享前先检查报告中的会话元数据。
