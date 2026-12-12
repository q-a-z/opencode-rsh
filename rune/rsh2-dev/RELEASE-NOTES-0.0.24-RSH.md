# OpenCode RSH 0.0.24

12 December 2026 · gateway `2.4.5-rsh.19`

## Ignore external instructions

- Enable the filter for a project in **Settings → Projects → [project] → General → Instruction policy**, then click **Save**. It applies to every session in that project.
- Enable it for an individual session in the composer's **Permission mode → Instruction policy**. The project setting still applies when the session toggle is off. Subagents inherit the active session setting.
- From the next request, the gateway excludes automatically loaded `AGENTS.md`, `CLAUDE.md`, and configured instruction paths or URLs, including entries previously injected into the conversation. The session keeps its conversation history. The model is told to treat instruction file contents in tool results as data. Tools retain their existing filesystem permissions.

## Install or update

Download the macOS ARM64 DMG for a fresh install. Existing RSH installs use the ZIP through the in-app updater. The app is ad hoc signed. See the [macOS installation instructions](https://github.com/q-a-z/opencode-rsh#installing-on-macos).

## SHA-256

- DMG — `6afb9a7868fdb7bcfdbe5a8d99079b440c97791b99bf368403fe25c2bdf92bca`
- ZIP — `36e7caf63dc7227c98a6a72be7a1320f4eb7c8a29fd6621f1d1de2d98e218d89`
