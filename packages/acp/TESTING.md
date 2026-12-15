# Testing Pi ACP

Run from the repository root. Install dependencies with `npm ci --legacy-peer-deps --ignore-scripts`. Pi must be on PATH. Terminal tests require Python 3 with `pexpect` and `pyte`.

```sh
npm --prefix packages/acp test
npm --prefix packages/acp run load-test
npm --prefix packages/acp run test:tui
node scripts/pack-package.mjs ./packages/acp --dry-run
node scripts/capture-package-media.mjs acp
```

The offline suite covers discovery, history deltas and invalidation, interleaved tool activity, process failure, cancellation, steering, report authorization and the worktree bridge (absent without the extension, single tool, Pi context and switch signal when present). The Pi CLI test uses an isolated agent directory, verifies the actual JSON timeline and session restoration and rejects any duplicate Pi tool execution. Its RPC check enables compaction for a short session, then verifies that turn usage sums above the 1M window and a truncated turn start no compaction. It also sends a steer during a long fixture turn and verifies that the turn ends after the running tool and the steer continues the same ACP session. The PTY test compares live and replayed collapsed/expanded tool results. The script uses a local ACP fixture, not a Google account. Pi 1.10 sometimes resolves the model before an extension provider's catalog and auth are published ([earendil-works/pi#8810](https://github.com/earendil-works/pi/issues/8810)). The load and PTY tests retry a run once only when Pi reports `Model … not found`, `No models available` or `No API key found for the selected model`, and print the retry. Any other failure fails at once.

The PTY test also answers a two-part `ask_question` with single- and multi-select dialogs, runs `/reload`, `/fork` and `/resume`, checks a truncated tool-only response, toggles thinking with Ctrl+T during a pending tool, and verifies that Esc marks a genuinely interrupted tool. Run `node --experimental-strip-types extensions/btw/tests/context.mjs` for the read-only side chat boundary.

The load test verifies that both `--approve` and `--no-approve` launch the fixture with exactly one `--dangerously-skip-permissions`. For live acceptance use an authenticated `agy` and an isolated test directory with no connected devices. Tool operations run without approval. These checks consume account quota:

- Start Pi with the absolute `extensions/acp.ts` path and `-ne`. Select a model returned by `agy models`. Request a file read, expand with Ctrl+O, exit, continue with `-c` and verify the native session ID was reused. Ask AGY to call `ask_question` with two questions, including a multi-select, and verify that the final tool card is not interrupted. Interrupt a long turn with Esc. In a temporary Git repository, load the worktree extension too and ask AGY to use `enter_worktree`. Verify that Pi switches to a forked session in the worktree, AGY edits only the worktree copy, `pwd` reports the worktree, and resuming that session keeps the AGY conversation. Without the worktree extension, AGY must report no `enter_worktree` tool. During a running `sleep` command, send a steering message and verify that it arrives after the command and AGY still knows the earlier work. Verify `/new`, `/tree` and `/fork` cannot leak discarded context, and switch away and back to check the delta.
- In Herdr, run `npm --prefix packages/acp run test:real-herdr`. Override `ACP_TEST_MODEL` if needed. This opens concurrent Reviewer and Explorer panes, checks that the fixture is unchanged, then runs a Worker with read and edit access. It checks three terminal reports, the exact file change and pane cleanup. The script loads the source extension explicitly. Test package selection separately after installation. Run Herdr's own deterministic tests and load test as well.
