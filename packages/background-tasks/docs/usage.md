# Background Tasks usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md)

## Try it

In a project with a test script, ask Pi to run tests in the background while reading the README. Press `Alt+J` to inspect the command, elapsed time, and recent output, or press `Alt+G` while a long foreground `bash` command is running to move it to the background without killing it. Close the panel with `Esc` to keep working.

## Agent Tools (`bash` & `background_task`)

- **`bash`** wraps Pi's native `bash` tool as a single shell execution entry:
  - Foreground commands run synchronously (explicit `timeout` up to **600s**). In interactive sessions (`tui` / `rpc`), commands without an explicit `timeout` automatically move to the background after **120s** without killing the process.
  - Set `run_in_background: true` for commands expected to take over ~2 minutes, one-shot condition waits (such as an `until` loop), or when independent work remains (no trailing `&`; default timeout **1800s**, default range `1`–`7200`).
  - Pressing **`Alt+G`** or sending a **`steer`** message (after 5s of foreground runtime) seamlessly moves running foreground `bash` commands to the background without dropping output bytes. Non-interactive (`print`/`json`) and nested Codemode calls stay strictly synchronous.
- **`background_task`** is `model-only` (hidden from Codemode) and manages up to **4** concurrent background tasks:

```text
bash({ command: "npm test", run_in_background: true, description: "Run workspace test suite", timeout: 600 })
background_task({ action: "list" })
background_task({ action: "output", id: "<task-id>" })
background_task({ action: "cancel", id: "<task-id>" })  # id optional when only one task is running
```

- **`output`** on a running task returns only what is new since the agent last looked, or says that nothing is new. A finished task returns its bounded tail.
- There is no `wait` action: after starting or backgrounding a command, the agent continues independent work or ends the turn and is resumed automatically on completion.

## User Controls & Status

Click **`1 shell` / `N shells`** on the bottom footer status row or press **`Alt+J`**, or press **`Alt+G`** to move a running foreground `bash` command to the background:

- **1 active shell:** opens **Shell details** directly. **Multiple:** opens **Background** list (`↑`/`↓`, `Enter`, or click; shows active + latest 20 finished).
- **Keys:** `←` back to list, `Esc` close, `x` cancel selected running shell. Opening a panel hides the footer cleanly and restores it on close.
- Runs locally via Pi's `createLocalBashOperations()` (honoring `shellPath` and `shellCommandPrefix` from settings)—no `/bg` command and no terminal multiplexer required.

## Completion, Cache Warming & Limits

- **Safe-boundary delivery:** Completions wake the agent only when finished, sending **status and private log path only** (never auto-injecting raw stdout/stderr). Reading a finished task through `output` consumes its pending reminder.
- **Idle cache warming:** While waiting on running tasks, Toolkit Core sends hidden refreshes at 90% of cache TTL (`toolkit-cache-refresh`, zero conversation history); stops automatically on miss or new user turn. See [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md).
- **Limits & cleanup:** Up to **4** concurrent background tasks; `output` returns the last **100 lines / 8 KiB**; disk logs cap at **32 MiB/task** and **256 MiB/session** (`0700`/`0600` temp files). Exit, `/new`, `/resume`, `/fork`, and `/reload` kill process groups and delete temp logs.

## Configuration

Optional settings live in `~/.pi/agent/background-tasks.json` (under your Pi agent directory):

```json
{
  "maxTimeout": 14400,
  "shortcuts": {
    "togglePanel": "alt+j",
    "moveToBackground": "alt+g"
  }
}
```

- **`maxTimeout`:** raises the maximum allowed `timeout` when `run_in_background: true` (default cap `7200`, valid integer seconds `7200`–`2147483`; invalid values fall back to `7200`). Restart Pi to apply; the default task timeout stays `1800` seconds.
- **`shortcuts.togglePanel`** (default `"alt+j"`) and **`shortcuts.moveToBackground`** (default `"alt+g"`): accept any Pi `KeyId` string (e.g. `"alt+b"`, `"ctrl+shift+b"`, `"f6"`), or `null` / `false` / `""` / `[]` to disable the shortcut so it never collides with your `~/.pi/agent/keybindings.json`. Invalid values fall back to the defaults. Run `/reload` (or restart Pi) after editing. When `togglePanel` is disabled, clicking the footer shell counter still opens the panel; when `moveToBackground` is disabled, 120s auto-backgrounding and 5s `steer` promotion still work.

## Troubleshooting

There is no `/bg` command. Set `timeout` on individual `bash` calls. If all four background slots are busy, let a task finish or cancel one; auto-backgrounding keeps the foreground command running instead of killing it. Save any needed diagnostics before changing sessions; do not publish logs as-is.
