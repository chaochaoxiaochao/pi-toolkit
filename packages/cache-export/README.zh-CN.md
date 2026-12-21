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

<details>
<summary>查看终端导出 → 看板浏览动图（GIF）</summary>

![终端执行 /cache_export --open 后弹出并浏览看板](docs/demo.gif)

</details>

## 快速开始

模型回复后在 Pi 输入 `/cache_export --open`，查看最近一段上下文。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/docs/usage.zh-CN.md)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/TESTING.md)。
