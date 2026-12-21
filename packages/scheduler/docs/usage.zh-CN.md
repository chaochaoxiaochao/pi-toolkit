# Scheduler 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.zh-CN.md)

## 跟着做

用 `/schedule add 5m 汇报测试进度` 建立五分钟提醒，用 `/schedule list` 检查间隔。工作结束后，用 `/schedule cancel <id>` 取消该条，替换为列表显示的 ID。只有一条提醒时可省略 ID。

```text
/schedule Check CI; report completion or failure.        # 默认每 20s 一次
/schedule add 5m Check deployment health.                # 自定义周期（1s–7d）
/schedule list                                           # 查看活动定时任务
/schedule cancel [schedule-id]                           # 仅有一个时可省略 ID
/schedule clear                                          # 清空全部
```

Agent 工具：`schedule({ action: "add" | "list" | "cancel" | "clear", every?, prompt?, id? })`（`add` 必须传 `every`）。

## 语义

- **安全投递：** 统一通过 `followUp` 排队等待当前回合结束；同一 schedule 最多积压 **1** 次，漏拍自动合并。
- **会话级清理：** `/new`、`/resume`、`/fork`、`/reload` 或退出时自动清理全部 timer。

## 常见问题

不需要配置文件。定时投递的是提示词，不是操作系统定时任务。模型正忙时请等当前回合结束，不要重复添加。`/schedule clear` 会移除当前会话的所有提醒。
