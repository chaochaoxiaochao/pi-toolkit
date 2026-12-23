# Background Tasks usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md)

## Try it

In a project with a test script, start the tests and ask the worker to read the README while they run. Press `Alt+J` to see the command, elapsed time and recent output. Close the panel with `Esc` to keep working. When the result arrives, ask for the first failing test, not a dump of the entire log.

## Agent Tool (`background_task`)

Exposed as `model-only` (not callable through Codemode). Max **2** concurrent running tasks; default timeout **1800s** (range `1`–`7200`, no unlimited).

```text
background_task({ action: "start", command: "npm test", description: "Run test suite", timeout: 600 })
background_task({ action: "wait", id: "<task-id>" })    # id optional when only one task is running
background_task({ action: "output", id: "<task-id>" })
background_task({ action: "list" })
background_task({ action: "cancel", id: "<task-id>" })  # id optional when only one task is running
```

- **`wait`** blocks until the task ends and returns its result. It returns early when you send a steering message, and after 4 minutes at most (`timeout` can only shorten this). The task keeps running in both cases. A follow-up message does not interrupt it.
- **`output`** on a running task returns only what is new since the agent last looked, or says that nothing is new. A finished task returns its full tail.
- For longer tasks the agent ends its turn and is resumed on completion.

## User Controls & Status

Click **`1 shell` / `N shells`** on the bottom footer status row or press **`Alt+J`**:

- **1 active shell:** opens **Shell details** directly. **Multiple:** opens **Background** list (`↑`/`↓`, `Enter`, or click; shows active + latest 20 finished).
- **Keys:** `←` back to list, `Esc` close, `x` cancel selected running shell. Opening a panel hides the footer cleanly and restores it on close.
- Runs locally via Pi's `createLocalBashOperations()`—no `/bg` command and no terminal multiplexer required.

## Completion, Cache Warming & Limits

- **Safe-boundary delivery:** Completions wake the agent only when finished, sending **status and private log path only** (never auto-injecting raw stdout/stderr). Getting a finished task's result through `wait` or `output` consumes its pending reminder.
- **Idle cache warming:** While waiting on running tasks, Toolkit Core sends hidden refreshes at 90% of cache TTL (`toolkit-cache-refresh`, zero conversation history); stops automatically on miss or new user turn. See [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md).
- **Limits & cleanup:** `output` returns the last **100 lines / 8 KiB**; disk logs cap at **32 MiB/task** and **256 MiB/session** (`0700`/`0600` temp files). Exit, `/new`, `/resume`, `/fork`, and `/reload` kill process groups and delete temp logs.

## Troubleshooting

There is no settings file or `/bg` command. Set `timeout` on the individual start request. If both slots are busy, let a task finish or cancel it. Save any needed diagnostics before changing sessions; do not publish the log as-is.
