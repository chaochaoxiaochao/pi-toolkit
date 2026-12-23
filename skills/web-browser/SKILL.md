---
name: web-browser
description: "Automate and inspect web pages in Chrome or Chromium through CDP. Use when a task requires real-browser navigation, reading or interacting with a page, visual checks, or console and network debugging."
license: Apache-2.0; see LICENSE
---

# Web Browser Skill

Minimal CDP tools for site inspection and debugging.

## Start / Stop Chrome (Prefer Headless)

```bash
./scripts/start.js --headless                 # Recommended: isolated reusable profile
./scripts/start.js --headless --profile       # Headless with a copy of your profile
./scripts/start.js                            # Visible window (for pick.js or manual login)
./scripts/start.js --headless --reset-profile # Clear a stopped cached profile before launch
./scripts/stop.js                             # Stop managed Chrome and background watch.js
```

Default port is `:9222` (override with `BROWSER_DEBUG_PORT=9333` and `BROWSER_BIN=/path/to/chrome`). **Use `--headless` by default**; extensions are disabled in headless mode while copied profile cookies/state remain available. Stop the managed browser with `stop.js` before switching between headless and headed mode or running `--reset-profile`.

Profile isolation:
- Default: `~/.cache/agent-web/browser/fresh-profile`; `--profile`: `~/.cache/agent-web/browser/profile-copy`.
- Never attaches to your live Chrome profile; `start.js` and `stop.js` refuse to touch unknown instances on `:9222`.
- `--reset-profile` refuses to delete an active or locked profile (even on another port or with missing `state.json`).
- Auto-detects Chrome on macOS, Linux, and WSL (Windows Chrome with a Windows-local isolated profile).

## Navigate

```bash
./scripts/nav.js https://example.com         # Navigate active tab
./scripts/nav.js https://example.com --new   # Open in new tab
./scripts/nav.js https://example.com --clean # Open in isolated clean context (no restart)
```

Use `--clean` to test logged-out state, fresh cookies, or clean storage without closing Chrome.

## Read the Page

```bash
./scripts/snapshot.js               # Viewport: headings, text, controls (up to 2000 chars)
./scripts/snapshot.js -i            # Controls only
./scripts/snapshot.js --all         # Whole document (up to 12000 chars)
./scripts/snapshot.js --screenshot  # Text view plus a viewport screenshot
```

Run `snapshot.js` to inspect a page cheaply. It prints the accessibility tree as text, notes content outside the viewport, and auto-captures a screenshot when the view is mostly visual (`canvas`/`img`/`video`/`iframe`).

Controls receive `[ref=eN]` and `data-pi-ref="eN"` (valid until the next snapshot or navigation):

```bash
./scripts/eval.js 'document.querySelector("[data-pi-ref=e6]").click(); "ok"'
./scripts/eval.js 'const e = document.querySelector("[data-pi-ref=e3]"); e.focus(); e.select?.(); document.execCommand("insertText", false, "user@example.com"); "ok"'
```

`insertText` triggers framework input events (unlike setting `.value`). Password values print as `[redacted]`. Iframe content is omitted, and refs inside shadow roots are not reachable via `document.querySelector`.

## Keyboard Input & Focus

```bash
./scripts/key.js Tab                 # Real CDP key press + activeElement & :focus-visible
./scripts/key.js Shift+Tab --repeat 3
./scripts/key.js Enter
./scripts/key.js Escape
./scripts/key.js Control+k
```

Dispatches trusted CDP `Input.dispatchKeyEvent` events and prints the resulting focused element (`tag`, label, `[ref=eN]`, `focus-visible`). Use this instead of `el.focus()` to verify real `Tab` order, focus traps, `:focus-visible`, and keyboard shortcuts.

## Evaluate JavaScript

```bash
./scripts/eval.js 'document.title'
./scripts/eval.js 'document.querySelector("button")?.click(); "clicked"'
./scripts/eval.js 'await Promise.resolve(document.title)'
```

Runs JS in the active tab (supports expressions, statements, and top-level `await`). Prefer single quotes.

## Device Emulation & Screenshots

```bash
./scripts/emulate.js --list
./scripts/emulate.js iphone-14          # Persists for nav, eval, snapshot, key, screenshot
./scripts/emulate.js pixel-7 --landscape
./scripts/emulate.js --reset

./scripts/screenshot.js                 # Current viewport
./scripts/screenshot.js --full-page
./scripts/screenshot.js --device iphone-14 --full-page
```

Reload after `emulate.js` if responses depend on mobile User-Agent. Use `snapshot.js` for text/controls and `screenshot.js` only for layout or visual checks.

## Pick Elements & Cookie Dialogs

```bash
./scripts/pick.js "Click the submit button"  # Interactive picker (requires headed Chrome)
./scripts/dismiss-cookies.js                 # Accept EU cookie banner (--reject to reject)
```

## Console, Errors, Network Headers & Cookies

`start.js` launches `watch.js` automatically, writing compact JSONL logs to `~/.cache/agent-web/logs/YYYY-MM-DD/<targetId>.jsonl` (and headers/extraInfo to a sibling `.headers.ndjson`).

```bash
./scripts/logs-tail.js                       # Dump compact console/error/network log
./scripts/logs-tail.js --follow              # Keep following
./scripts/net-summary.js                     # Status counts, failures, blocked-cookie count
./scripts/net-summary.js --headers api       # Request/response headers + blocked cookies (filtered)
./scripts/net-summary.js --cookies           # Live tab-context cookies (incl. HttpOnly) + blocked
```

`--headers` and `--cookies` redact `Cookie`, `Set-Cookie`, and `Authorization` values and omit noisy browser boilerplate by default; add `--raw` to see full values and all headers, or `--limit <n>` to adjust count. Run `./scripts/watch.js` only if you need to start logging manually.
