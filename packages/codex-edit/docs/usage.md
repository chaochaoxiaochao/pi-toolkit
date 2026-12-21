# Codex Edit usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/codex-edit.json)

## Try it

In a disposable Git repository, create and commit `notes.txt` with one line, `draft`. Select a matching model, then ask Pi to change that line to `ready`. Check `git diff -- notes.txt` before accepting the result. Switch to a nonmatching model and check that the footer returns to `editor: edit`.

- Supports `Add File`, `Delete File`, `Update File` (multi-hunk & sequential updates), and `Move to` (preserving executable bits).
- Full in-memory preflight rejects workspace escapes, unsafe symlinks, path conflicts, and ambiguous or stale hunks before touching disk.

## Troubleshooting

If the footer still shows `edit`, check the API as well as the model ID and run `/reload`. Model names alone do not enable patching. For a stale or ambiguous hunk, read the current file again and add distinguishing context instead of forcing the change.
