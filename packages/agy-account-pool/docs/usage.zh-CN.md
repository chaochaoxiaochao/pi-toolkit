# AGY 账号池使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/README.zh-CN.md)

## 跟着做

需要本机 Linux、安装了 `python3-secretstorage` 的 `/usr/bin/python3`、已解锁的 Secret Service `login` 钥匙串和 `PATH` 中的 `agy`。不支持 SSH、文件凭据、Desktop 同步或自定义 Gemini 目录。

1. 先运行 `agy-pool add`（或在 Pi 中运行 `/agy_pool add`）保存当前 AGY 登录。
2. 在终端运行 `agy login` 登录第二个账号，再运行一次 `agy-pool add`。
3. 运行 `agy-pool status` 或 `/agy_pool status` 查看已保存账号和当前账号额度。
4. 运行 `agy-pool use` 或 `/agy_pool use` 切换账号（可追加编号或邮箱，也可交互选择）。

```text
agy-pool add      | /agy_pool add       收录或更新当前登录
agy-pool status   | /agy_pool status    列出账号并查询当前号额度
agy-pool use      | /agy_pool use       切换到已保存的账号
agy-pool remove   | /agy_pool remove    仅从池中删除副本，不退出登录
```

## 边界与 Pi ACP 联动

- **全局生效：** 切换会覆盖当前 Linux 用户 `login` 钥匙串中的 AGY 登录条目。已打开的原生 `agy` 终端需要自行重开。
- **槽位隔离：** Legacy（`antigravity`）与 Unified（`antigravity-unified`）槽位分开保存。切换前必须先收录当前登录。
- **Pi ACP 续跑与交接：** `add` 和 `use` 会更新 `~/.gemini/pi-agy-generation`。下一轮请求时，Pi ACP 默认 `agy` Provider 会重启 `agy acp`，跳过旧账号的原生续跑和分叉，新建原生会话并把最近约 32,000 字符的文本历史发送给新账号。不想跨账号共享上下文时先执行 `/new`。
- **绕过账号池直接登录：** 如果后来直接运行了 `agy login`，需要执行 `agy-pool add` 同步副本并通知 ACP。

## 常见问题

- **切换未完成（`pending`）：** 钥匙串写入失败时，`~/.gemini/pi-agy-generation` 会保留 `pending`，Pi ACP 会拦截继续请求以防误复用旧会话。先运行 `agy-pool status` 核对当前激活账号，再重试 `agy-pool use` 或用 `agy-pool add` 确认当前登录。
- **钥匙串未解锁或缺少依赖：** 先解锁 Linux `login` 钥匙串，并确认 `/usr/bin/python3 -I -c "import secretstorage"` 正常退出。
