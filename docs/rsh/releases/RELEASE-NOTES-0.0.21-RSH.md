# OpenCode RSH 0.0.21

10 December 2026 · bundled gateway `2.4.5-rsh.16`

## Changes

- When the sidebar is folded, sessions from the current project appear as compact tabs across the top of the main panel. The strip scrolls horizontally when the tabs do not fit.
- The active session is underlined. A right click on a tab opens the same context menu as a session row, including pin and unpin. Pinned sessions stay at the beginning of the strip.
- The tab strip reserves space for the panel control at narrow desktop widths, and truncated tab titles show their full text on hover.

## Release assets

Publish `OpenCode-RSH-0.0.21-macos-arm64-RSH.dmg` for manual installation and `OpenCode-RSH-0.0.21-macos-arm64-RSH.zip` for in-app updates under the stable `v0.0.21` release. The ZIP name must match the updater's expected asset name. Both builds are signed ad hoc and are not notarized by Apple.

## Verification

- Desktop dev build and project guardrails passed (11/11).
- The session strip was rendered at 1280 × 820 and 900 × 650; a scripted horizontal scroll moved the visible tabs, and a scripted click changed the active session.
- Gateway typecheck passed across 2,127 files; 276 targeted gateway tests and all 10 memory-worker tests passed.
- The packaged app rendered a headless snapshot, passed its Office configuration and unwind checks, and its ad hoc signature was verified. The mounted DMG reported `opencode-rsh 0.0.21 (RSH)` and passed `hdiutil verify`; the ZIP passed its CRC check.
- The app bundle and ZIP contain no SQLite databases, memory stores, logs, JSONL records, key files, or environment files.

## SHA-256

- DMG: `35fbc24bb980efa1d53b5940dab8e88f2a0d2a2f730217c5e02dc84578015387`
- ZIP: `661735a4b4ee92f2e275cceb59f5f88978118c87aeff73eb8be8907be12bff41`
