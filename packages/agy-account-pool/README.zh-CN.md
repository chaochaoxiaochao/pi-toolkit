# AGY 账号池

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/README.md) · 简体中文

**做什么：** 在 Linux 终端用 `agy-pool` 或在 Pi 用 `/agy_pool` 手动切换 Antigravity CLI 账号。

**为什么：** 额度用完后，自己选另一个账号，在原 Pi 会话继续。不自动重试，也没有后台监听。

## 安装与使用

需要本地 Linux、安装了 `python3-secretstorage` 的 `/usr/bin/python3`、已解锁的 Secret Service `login` 钥匙串和 PATH 中的 `agy`（验证版本 1.5.31）。不支持 SSH、文件凭据、Desktop 同步或自定义 Gemini 目录。

```sh
pi install npm:@maxiaochao/pi-agy-account-pool
# 需要终端命令时安装到 PATH：
npm install -g @maxiaochao/pi-agy-account-pool
```

先用 `agy-pool add` 保存当前账号，**再**在终端用 `agy login` 登录另一个账号，再次执行 `agy-pool add`。登录与续期由 AGY 负责。

| 终端 | Pi | 操作 |
|---|---|---|
| `agy-pool add` | `/agy_pool add` | 收录或更新当前登录 |
| `agy-pool status` | `/agy_pool status` | 列出账号，通过 `agy usage --json` 查询当前号额度 |
| `agy-pool use` | `/agy_pool use` | 选择账号，也可追加编号或邮箱 |
| `agy-pool remove` | `/agy_pool remove` | 选择或指定编号、邮箱删除副本，不退出登录 |

切换对本机当前用户全局生效。副本按邮箱存入登录钥匙串，Legacy 与 Unified 分开管理。切换前必须收录当前号。已开的原生终端需要自行重开。绕过账号池登录后，要执行 `add` 通知 ACP。

执行 `add` 或 `use` 后，新版 Pi ACP 的 `agy` Provider 在下一轮检查 `~/.gemini/pi-agy-generation`，重启子进程，新建原生会话，并将最近约 32,000 字符的文本历史**发送给新账号**。需要隔离时先 `/new`。切换失败留下 `pending` 标记时，先 `status` 核对，再重试 `use` 或 `add` 确认当前登录。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/docs/usage.zh-CN.md) · [测试](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/TESTING.md)

![状态](https://raw.githubusercontent.com/chaochaoxiaochao/pi-toolkit/main/packages/agy-account-pool/docs/screenshot.png)
![切换](https://raw.githubusercontent.com/chaochaoxiaochao/pi-toolkit/main/packages/agy-account-pool/docs/demo.gif)
