# OpenCode RSH

OpenCode RSH is an independent Apple Silicon desktop project developed at
[q-a-z/opencode-rsh](https://github.com/q-a-z/opencode-rsh). It combines a native client based on
[OpenCode Rune](https://github.com/anomalyco/opencode-rune), a gateway and CLI based on
[OpenCode](https://github.com/anomalyco/opencode), and a Graph Memories worker. The upstream
projects retain their own identities and licenses; this repository is not a GitHub fork of either.

## What RSH adds to OpenCode Rune

This list covers the additions and changed behavior in the RSH 0.0.20 release, rather than
features inherited unchanged from Rune.

- **An independent app and backend.** OpenCode RSH has its own app identity, configuration and
  data locations, bundled `opencode-rsh` gateway and CLI/TUI, and a GitHub release update feed.
- **Project-based session navigation.** The compact Inbox groups sessions under collapsible
  projects, shows activity age and forked sessions, and supports forking from a session menu.
  Sessions outside projects appear under **This computer**, each with its own
  `~/.opencode-rsh/workspace/<UUID>` directory.
- **Artifacts.** A file manager rooted in the selected project, with text and image previews,
  Quick Look, folder creation, rename, copy, move, delete with confirmation, and Reveal in Finder.
- **Graph Memories.** A separate local ARM64 process stores extracted facts and relationships,
  supports semantic search and graph exploration, and recalls relevant memories into a session.
  Global and project scopes have separate controls, including scoped or complete deletion.
- **Dreaming.** Optional manual or scheduled analysis proposes links, duplicate resolution,
  contradictions, and derived knowledge from existing facts. Proposals can be reviewed, applied,
  rejected, or undone; external model analysis requires a separate opt-in.
- **Agents and prompts.** Six configurable specialist roles, Build and Plan settings, agent
  defaults, session handoff tools, and an editor for RSH's prompt registry and policy text.
- **Providers and models.** Connection testing, endpoint and API-mode editing, model management,
  custom HTTP headers, and a reviewed import flow for OpenCode, ZCode, Pi, OpenClaw, and Hermes
  provider configurations without importing their credentials.
- **MCP and project configuration.** Local and remote MCP server editing with connection tests
  and global or project scope; forms for project instructions, references, slash commands,
  language servers, formatters, and web search.
- **Composer and settings.** Context-window usage ring, Token Saver controls, sampling profiles,
  independent chat and composer widths, a theme editor and presets in Appearance, and effective
  permission rules in Policies & approvals.
- **Activity views.** Session Trajectory and provider/model Usage views for steps, tokens,
  costs, and recent activity.
- **RSH-specific privacy defaults.** OpenTelemetry export is disabled, and the client does not
  update from the stock OpenCode or Rune release feeds.

| Directory | Component |
| --- | --- |
| [rune](rune/) | Native macOS client, composer, and settings plugins |
| [gateway-composer](gateway-composer/) | OpenCode fork with the gateway, CLI/TUI, and configuration APIs |
| [graph-memory](graph-memory/) | ARM64 Graph Memories and Dreaming worker |
| [docs](docs/) | Design notes for the current implementation |

## Development

The [Rune development instructions](rune/rsh2-dev/README.md) cover the isolated backend, native
client, bundled CLI and macOS package. The gateway source is in `gateway-composer`; the native
client is in `rune`; the memory worker is in `graph-memory`. Each component has its own build
toolchain. The component baselines are described in the
[initial release notes](rune/rsh2-dev/RELEASE-NOTES-0.0.1-MCP.md).

## Installing on macOS

Download the DMG from the [latest release](https://github.com/q-a-z/opencode-rsh/releases/latest),
open it, and copy OpenCode RSH to Applications. If macOS says the DMG or app was **“Not Opened”**,
try opening it once, then go to **System Settings → Privacy & Security → Open Anyway** and confirm
**Open**. If the warning appears again when you first launch the copied app, repeat those steps
for the app. See [Apple's instructions](https://support.apple.com/en-us/102445) for this per-app
override; there is no need to disable Gatekeeper globally.

The current release is signed ad hoc and is **not notarized by Apple**. Its signature checks file
integrity but does not identify a verified developer. Only use the override if you trust this
repository and the downloaded release. The [v0.0.20 release notes](https://github.com/q-a-z/opencode-rsh/releases/tag/v0.0.20)
list SHA-256 checksums for the DMG and ZIP. Future releases need Developer ID signing and Apple
notarization to open without this warning.

Why the extra click? I'm too greedy to pay Apple $99/year for the Developer Program, so use
**Open Anyway** in Privacy & Security for this release.

Versions earlier than 0.0.20 need a one-time manual installation before they can use this
repository's in-app updater.

## Releases and updates

The macOS app checks the latest stable published release of this repository, tagged `v<version>`
(for example, `v0.0.20`). A newer release must include
`OpenCode-RSH-<version>-macos-arm64-RSH.zip`; GitHub's SHA-256 asset digest is checked before
installation. The updater also checks the app's bundle ID, version and code signature before
replacing the installed bundle. A ready RSH update installs automatically when the app quits and
is used on the next launch; the user can also choose to restart into it immediately. The matching
DMG remains available for manual installation.
The [packaging script](rune/rsh2-dev/make-dmg.sh) produces both files. Updates from OpenCode Rune
or OpenCode are incorporated through reviewed source changes, not downloaded directly by the app.
