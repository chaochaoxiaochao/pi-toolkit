## 2027-01-01 - v0.4.6

- Release what changed since each package's last version; see the entries below
- Support the Bash that comes with macOS in the guest installer.

## 2026-12-23 - v0.4.5

- fix guest committed state leak on write error and prune redundant logic

## 2026-12-23 - v0.4.4

- Track pi-claude-code 53f46bb5f05a (https://github.com/earendil-works/pi-claude-code/compare/0665b571fe36e4faa894a57c20c2c0be047f3e11...53f46bb5f05ac97c01f077b5bc7b6bb765ce415f). Run /claude-cage-setup after updating.

## 2026-12-15 - v0.4.3

- polish pi.dev metadata, bilingual README, architecture diagram, and HiDPI demo

## 2026-12-11 - v0.4.2

- Keep the real failure and guest stream activity in diagnostics
- Run `/claude-cage-setup` after updating: guest stream timeouts and upstream turn failures now report elapsed time, time since the last stream event, the last event type, and how many tool-call JSON characters arrived.
- Keep the real failure text in a `claude-cage.failure` diagnostic when the error shown in Pi is replaced to suppress automatic replay.

## 2026-12-11 - v0.4.1

- Use resettable stream inactivity timeouts and remove the fixed whole-turn deadline
- Run `/claude-cage-setup` after updating: the guest now keeps Pi's `timeoutMs` as a resettable Claude Code inactivity limit instead of using it as a whole-turn deadline.
- Keep actively streaming turns alive until completion or cancellation; remove Claude Cage's fixed 20-minute whole-turn cap.

## 2026-12-10 - v0.4.0

- Use the Cage-managed account for each connection, track pinned upstream updates, and stabilize the date reminder for prompt caching.
- Run /claude-cage-setup after updating: the guest bridge now speaks protocol v3 and reports its Cage account and pinned pi-claude-code revision.
- Start each connection with `cage run --claude-account auto` (Cage 0.2.1-wired.2 or later), so Pi uses the same globally scheduled Cage Claude account as a Workbench Claude terminal, locked for the connection's lifetime.
- Keep and validate the Cage account profile in the guest and run the real Claude Code with it, not Cage's account shim, which drops `ANTHROPIC_BASE_URL` and bypasses the upstream relay (every tool-call turn failed with "final response differs from its incremental stream" after being billed); replace the misleading `claude auth login` hint with the Cage account panel.
- Move the pinned pi-claude-code revision to `guest/upstream.json`, fail with a `/claude-cage-setup` instruction when the guest runs another revision or protocol, and record the discovering account in the model cache.
- Apply upstream PR #35 as a local patch (`guest/patches/pr35-date-reminder.patch`) so the date reminder stays at the end of the request instead of breaking the cached prefix (upstream issue #34). The sync workflow drops it once upstream contains it.
- Add a daily upstream sync workflow that auto-merges passing pi-claude-code updates and files a `claude-cage-upstream-blocked` Issue on failure; Pi warns once at startup while such an Issue is open.
- Keep the cached model catalog when only the Cage executable path changes, so upgrading Cage no longer empties `/model`; it is still discarded when `config` or `servicePath` changes.
- Show Claude Code five-hour plan-limit failures with their reported reset time instead of the generic retry-suppression error.

## 2026-11-25 - v0.3.0

- Integrate Pi cache warming and cap upstream cache breakpoints at four
- Integrate with Pi's CacheWarmer using verified adaptive-thinking model metadata and one-hour retention.
- Let real Cage turns and status, model-discovery, or setup commands cancel and preempt low-priority warming requests on the single guest connection.
- Keep unsafe models out of warming, preserve cache usage entries, and document the authorized real A/W/B/C acceptance with no observed #34 signature.
- Pin the exact head of upstream PR #41 so replay requests never exceed Anthropic's four `cache_control` blocks. Add the eight-shape installed-upstream regression and verify the previously failing warm system-prompt update through the real Cage route.

## 2026-11-24 - v0.2.0

- Replace the socket daemon with one persistent bounded stdio connection per Pi runtime, transcript append synchronization, and fail-closed v1 migration
- Replace the shared socket-activated guest daemon and per-request client with one lazy, persistent stdio service per Pi runtime.
- Add bounded 256 MiB framing, backpressured writes, compact delta streaming, 20-minute turns, transcript full/append synchronization, and fatal `/reload` diagnostics.
- Migrate profiles from `clientPath` to `servicePath`; confirmed setup automatically replaces an exact marker-owned v1 installation and removes its old systemd files.

## 2026-11-24 - v0.1.1

- Diagram the host and guest architecture and explain pinned adapter upgrades.

## 2026-11-24 - v0.1.0

- Add an optional Claude Cage provider with host Pi tools, a socket-activated guest worker, and Herdr Persona setup.
- Add an opt-in host Pi provider and socket-activated guest worker using a pinned pi-claude-code adapter.
