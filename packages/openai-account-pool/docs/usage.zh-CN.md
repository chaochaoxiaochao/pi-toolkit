# OpenAI Account Pool 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md)

## 跟着做

安装后在 Pi 内运行 `/codex_pool`。首次设置可能迁移当前登录。用 `/codex_pool status` 检查结果。全局偏好影响新会话，已有会话可能继续沿用原选择。执行 `/codex_pool use auto` 取消偏好。

```text
/codex_pool            交互式添加向导（首次自动迁移现有登录）
/codex_pool status     显示状态面板并后台刷新 5h/周配额和订阅信息（★首选、●当前会话）
/codex_pool use [n]    设置全局首选账号（`use auto` 恢复编号顺序）
/codex_pool remove     移除账号（支持 `remove 2` 或 `remove email`）
/codex_pool off        卸载前恢复原生单账号登录
```

## 切换策略与凭据边界

- **订阅信息：** 面板先显示缓存，再更新额度，最后补充套餐、到期日（本地时间）和自动续订状态。订阅接口是非公开接口，查询失败时显示的上次记录可能已过时。订阅信息不影响切号。
- **严格切号条件：** **仅**在结构化 `usage_limit_reached` 或明确授权失效（`invalid_grant`、强制刷新后仍 `401`），且**尚未向外输出任何内容前**切换。普通 `429`、`5xx` 与网络错误绝不切号。
- **凭据权威：** `~/.pi/agent/auth.json` 仍是唯一凭据存储（主 `openai-codex` 条目只存非秘密引用）。跨进程冷却与 30 秒单探针恢复租约存在 `~/.pi/agent/openai-account-pool/state.json`。
- **会话粘性：** 活动会话保持绑定当前可用账号以保住 Prompt Cache；过期令牌加锁刷新，避免多进程重复换票。

## 常见问题

这里不提供可复制的 JSON 模板。请通过交互命令操作，不要直接修改认证文件或运行状态。不要公开状态输出。卸载前先运行 `/codex_pool off` 并确认原生登录可用，再移除扩展。
