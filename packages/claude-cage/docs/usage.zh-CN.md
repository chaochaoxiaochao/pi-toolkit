# Claude Cage 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json)

## 跟着做

先启动 Linux Cage 虚拟机，在 Workbench 中确认客机 CLI 已就绪。配置三个路径后再执行安装。状态检查成功后，用 `/model` 选择 `claude-cage/…` 模型，让它读取项目中一个公开的小文件。文件操作发生在宿主机，不是虚拟机副本。

在 Pi 中完成安装与校验（账号在 Cage Workbench 登录，不用 `/login`）：

```text
/reload
/claude-cage-setup
/claude-cage-status
/model
```

## 核心机制

- **单条持久 stdio，无局域网端口：** 每个 Pi 运行时按需持有单个 `cage run --claude-account auto` 子进程（≤ 256 MiB 帧长 NDJSON），首次发送完整会话，后续增量追加。
- **1 小时 Prompt Cache 保活：** 使用 `PI_CACHE_RETENTION=long pi` 在支持自适应思考的模型上开启 `long: 3600` 缓存，用户新回合会立即抢占正在进行的保活请求且不重放。
- **凭据隔离与 fail-closed 更新：** 凭据不离开虚拟机（`CLAUDE_CONFIG_DIR` 与 `ANTHROPIC_BASE_URL` 留在客机）。更新后执行 `/reload` 与 `/claude-cage-setup`，协议或版本不匹配会显式失败。
- **故障边界：** Provider 限流/计费错误保持连接可用且不重放；协议损坏或进程中断会安全关闭连接，执行 `/reload` 重连。

## 常见问题

安装拒绝服务路径时，请检查客机的主目录，不是宿主机主目录。升级后先重新执行安装再重试。不要把客机登录状态复制到宿主机。配置通过本地校验不代表虚拟机已运行。
