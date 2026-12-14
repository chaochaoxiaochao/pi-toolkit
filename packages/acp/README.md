# Pi ACP

Use the official [Antigravity CLI](https://antigravity.google/docs/cli/acp/) as an agent inside Pi. Pi keeps the editor, commands, session tree and terminal. AGY owns inference, tools, project rules, skills, MCP and context management. This is not a model proxy. The design draws on T3 Code’s ACP adapter and the history handoff in `pi-antigravity-acp-provider`.

![Expanded Pi tool cards](docs/screenshot.png)
![Pi Ctrl+O demonstration using an offline ACP fixture](docs/demo.gif)

## Install and update

**AGY automatically approves tool requests in every session.** Shell commands, file changes and actions on connected devices can run without confirmation. This includes Herdr children and ordinary sessions in projects Pi does not trust. This flag does not suppress conversational questions.

Requires Pi 1.10+, Node 22.19+ and an authenticated `agy` on PATH. Tested with Pi 1.10.0 and AGY 1.5.30 on Linux. From the toolkit checkout, try it without changing installed extensions:

```sh
agy models
pi -ne -e ./packages/acp/extensions/acp.ts --model agy/gemini-4-neon
```

For the published package, install or update separately:

```sh
pi install npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-acp
```

Use `/model` to select an `agy/` model advertised by your account. Shift+Tab selects its available effort variants. Try `Read package.json and describe the test scripts`, then Ctrl+O to expand results. Pi's explicit `/skill:name` expansion remains user input. The adapter does not forward Pi system messages or Pi's tool catalog. AGY may load its own customizations from the workspace and your profile. Only use it in trusted projects.

## Configuration

No configuration is required. Pi ACP always adds `--dangerously-skip-permissions` to the AGY session command. Neither `pi --no-approve` nor custom `args` turns off automatic approval. Model discovery still runs `<command> models`. The first start waits for it, about 3 seconds with AGY 1.5.30. Pi stores the catalog in `models-store.json`. Later starts use the stored catalog, and interactive Pi refreshes it in the background after the UI opens. A model added to your account shows up after that refresh. Print mode and `--list-models` use the stored catalog only.

Optional configuration in `~/.pi/agent/acp.json` (or `$PI_CODING_AGENT_DIR/acp.json`):

```json
{"agents":{"agy":{"adapter":"antigravity","command":"agy","args":["acp"]}}}
```

Keys are provider IDs; use unique names. The command is an executable, not a shell string. The example launches `agy acp --dangerously-skip-permissions`. Only Antigravity is supported today. Login and updates remain with AGY.

## Sessions and limits

- Only the active Pi conversation may invoke this agent. The toolkit disables `/btw` on ACP models. For `/tree`, choose navigation without a generated summary or switch to another provider first. A side request cannot replace the main checkpoint.
- On startup or turn failure the adapter includes up to four short CLI diagnostics from the last 8 KiB of stderr. It filters common credentials, URLs and terminal escape sequences. Review diagnostics before sharing them.
- The first AGY turn opens an ACP session. Continuing a saved Pi session uses `session/load` when the provider, cwd and history prefix still match. If AGY reports that the session is missing, Pi opens a new session with bounded history. Other load errors are surfaced. Local checkpoints in `acp-sessions/` store IDs and a fingerprint, not transcripts or credentials. Pi invalidates the checkpoint before prompting so a failed prompt is not replayed automatically. Pi and AGY retain their own conversation files.
- On first use or after a branch change, Pi sends up to about 32,000 characters of recent visible history as untrusted context. Switching back to AGY sends just the missing turns. This can include prior tool results from other providers. No previous images, reasoning, running tasks or system messages are transferred. A handoff is not a full state migration.
- Read and shell results use Pi's native renderers where the ACP event supplies the path or command. Other tools, including delegated work, use generic cards. Diff content uses Pi diff formatting. Output is capped per card. No second execution. The renderer depends on the Pi 1.10 assistant component and must be rechecked on Pi upgrades.
- AGY 1.5.30 ends a native `ask_question` turn with the tool still pending, especially when permission bypass is enabled. Pi ACP detects its structured question payload, opens Pi selection dialogs, stores the selected answers in the tool card, and sends them back inside the same visible Pi turn. Multiple questions are shown in order. A multi-select question asks Yes/No for each option. Esc leaves the question tool interrupted. In headless mode, AGY's text question remains visible for the next user turn.
- Pi compaction is disabled on this provider; AGY manages its own context. The context/output limits shown are catalog estimates, not a subscription quota. Usage is shown only when reported; cost is not calculated. One Pi turn can contain many AGY model calls. Input, output and cache counts are totals for the turn. The context percentage uses AGY's last reported context size (`usage_update.used`), not the turn total.
- Each Pi runtime keeps one AGY process across turns, including idle time. It closes on `/reload`, `/new`, `/resume`, fork, exit, a failed turn, or after each Herdr child turn. A new process continues the saved AGY session with `session/load`.

## Herdr Subagents

Enable this package in the parent Pi and use a matching version of Herdr Subagents. Add a Persona entry to `~/.pi/agent/herdr-subagents.json` (choose an available model):

```json
{"personas":{"reviewer":{"model":"agy/gemini-4-neon","packages":["@maxiaochao/pi-acp"]}}}
```

Use the same resource selector for Explorer or Worker. Only child sessions expose the attempt-bound `subagent_report` tool. AGY calls it via an authenticated loopback MCP server; the bridge cannot run other Pi tools. The existing Herdr report policy handles missing reports. A text answer alone is not success.

For each child turn the extension writes a unique temporary custom agent under `~/.gemini/config/agents/` with the Herdr Persona instructions. It removes the file on normal cleanup. Abrupt termination may leave a `pi-<uuid>.md` file. Read roles get `read_file` only; give them explicit paths, including a prepared diff for reviews. Workers also get edit, write, command and task tools. Neither profile requests native delegate tools. Tool selection is not an OS sandbox: use a trusted AGY profile, including its own hooks and MCP servers. Herdr selects its own `--agent` and still requires a trusted workspace.

See [TESTING.md](TESTING.md) for verification and live-account tests.
