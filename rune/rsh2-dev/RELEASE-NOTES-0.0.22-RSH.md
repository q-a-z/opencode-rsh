# OpenCode RSH 0.0.22

12 December 2026 · gateway `2.4.5-rsh.17`

## Changes

- **Context breakdown in Trajectory.** Expand a model call to inspect estimated token counts for the system and harness instructions, Policy, session instructions, recalled memory, compaction checkpoints, conversation and tools. Provider usage and cache counters are shown separately.
- **Review changes by turn.** Open Changed files below a completed turn and use the + next to a line to add a comment to your draft. The quote includes the file, line, side of the diff and text from that turn's snapshot. Send the message when the draft is ready.
- **Compaction for oversized sessions.** When preparing a summary for a request that no longer fits, RSH reduces routine tool output first and gives recent user instructions and tool errors more room. System, Harness and Policy text are unchanged.

## macOS Apple Silicon

Use the DMG for manual installation. The ZIP is used by the in-app updater. The app is signed ad hoc and has no Apple notarization. See the [installation instructions](https://github.com/q-a-z/opencode-rsh#installing-on-macos).

## Verification

- A local test session changed the same file twice. Each turn retained its own diff. Opening a line comment quoted the historical line in an unsent draft.
- The Trajectory panel rendered the context breakdown separately from provider counters in the macOS app.
- 333 gateway tests, 10 memory-worker tests and 11 desktop guardrails passed. The oversized-compaction regression test verified that an earlier user requirement survived in the summary request.
- The macOS package passed a headless launch, signature verification, DMG validation and ZIP integrity checks. No memory stores or logs were found in the packaged app.

## SHA-256

- DMG — `0d22eaeb3178a634eee2bc78e4fd7fbcb39b89b0cf319f4d1424ce3d66cb2e78`
- ZIP — `338223f674f961b85b0e5fad4f74f2a883b9405b8d772b9cadffaf166e90f84a`
