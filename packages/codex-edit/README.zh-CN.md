# Pi Codex Edit (`apply_patch`)

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-codex-edit)](https://www.npmjs.com/package/@maxiaochao/pi-codex-edit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/package.json)

按模型自动路由编辑工具：选中 GPT/Codex 模型时左下角自动切换为 `editor: apply_patch`，非 Codex 模型保留原生 `edit`。

**为什么做：** Codex 系列模型围绕 `apply_patch` 补丁格式训练，使用通用字符串替换更容易匹配失败；按模型自动切换并做内存预检与原子写回，既提成功率又不影响其他模型。

![左下角 editor: edit → editor: apply_patch 切换标注与多 hunk diff](docs/screenshot.png)

## 安装与更新

已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装，勿重复安装：

```bash
pi install npm:@maxiaochao/pi-codex-edit
pi update npm:@maxiaochao/pi-codex-edit
```

## 演示

<details>
<summary>查看模型切换（editor: edit → editor: apply_patch）与补丁执行动图（GIF）</summary>

![非 Codex 切到 Codex 模型、左下角状态变化与多 hunk 补丁](docs/demo.gif)

</details>

## 快速开始

用 `/model` 选择匹配的模型，检查底栏是否显示 `editor: apply_patch`。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json)

## 基准与测试

首次编辑成功率从 **85% 提升至 95%**（20 用例），100 任务三臂对比 **91.25% → 92.00%** 且零局部回退。详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/TESTING.md) 与 [docs/test-report.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/test-report.md)。
