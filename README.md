<h1 align="center">OpenCode RSH</h1>

<p align="center"><strong>A native macOS workspace for sessions, projects, and local memory.</strong></p>

<p align="center">
  Built on <a href="https://github.com/anomalyco/opencode-rune">OpenCode Rune</a> and
  <a href="https://github.com/anomalyco/opencode">OpenCode</a>, with an independent app,
  gateway, and Graph Memories worker.
</p>

<p align="center">
  <a href="https://github.com/q-a-z/opencode-rsh/releases/latest">Download for Apple Silicon</a> ·
  <a href="#what-rsh-adds-to-opencode-rune">Explore what changed</a> ·
  <a href="#development">Build from source</a>
</p>

---

> [!NOTE]
> This is an independent project, not a GitHub fork of Rune or OpenCode. The upstream projects
> retain their own identities and licenses. This source branch uses OpenCode 2.6.1 as its base.

| Work in one place | Remember across sessions | Keep control |
| --- | --- | --- |
| Browse projects, sessions, forks, artifacts, and activity in a native client. | Search a local knowledge graph and review Dreaming proposals before applying them. | Configure agents, prompts, models, MCP servers, permissions, and project settings. |

**Jump to:** [Features](#what-rsh-adds-to-opencode-rune) · [Components](#repository-map) ·
[Install](#installing-on-macos) · [Development](#development) · [Updates](#releases-and-updates)

## What RSH adds to OpenCode Rune

The following are additions or changed behavior relative to stock OpenCode Rune.

### Workspace and sessions

- **An independent app and backend.** OpenCode RSH has its own app identity, configuration and
  data locations, bundled `opencode-rsh` gateway and CLI/TUI, and a GitHub release update feed.
- **Shutdown on last window close.** Closing the last desktop window exits RSH and stops
  its managed local gateway and background workers, including a gateway that is still starting.
- **Project-based session navigation.** The compact Inbox groups sessions under collapsible
  projects, shows activity age and forked sessions, and supports forking from a session menu.
  Sessions outside projects appear under **This computer**, each with its own
  `~/.opencode-rsh/workspace/<UUID>` directory.
- **Sessions at the top when the sidebar is folded.** The current project's sessions appear as
  compact, horizontally scrolling tabs. The active session is underlined; a right click opens
  the session menu, and pinned sessions stay at the start of the strip.
- **Artifacts.** A file manager rooted in the selected project, with text and image previews,
  Quick Look, folder creation, rename, copy, move, delete with confirmation, and Reveal in Finder.

### Memory and automation

- **Graph Memories.** A separate local ARM64 process stores extracted facts and relationships,
  supports semantic search and graph exploration, and recalls relevant memories into a session.
  Global and project scopes have separate controls, including scoped or complete deletion.
  An explicit chat command such as `Remember: 42` or `Запиши в память — 42` saves directly
  to the graph without calling a model. Sessions under **This computer** share the global scope.
- **Dreaming.** Optional manual or scheduled analysis proposes links, duplicate resolution,
  contradictions, and derived knowledge from existing facts. Proposals can be reviewed, applied,
  rejected, or undone; external model analysis requires a separate opt-in.

### Configuration and control

- **Agents and prompts.** Six configurable specialist roles, Build and Plan settings, agent
  defaults, session handoff tools, and an editor for RSH's prompt registry and policy text.
- **Providers and models.** Connection testing, endpoint and API-mode editing, model management,
  custom HTTP headers, and a reviewed import flow for OpenCode, ZCode, Pi, OpenClaw, and Hermes
  provider configurations without importing their credentials. In **Edit provider → Headers**,
  **Client profiles** offers 21 presets for agent clients. A preset selects the API format and
  adds JSON and streaming response headers to the draft for review before saving.
- **MCP and project configuration.** Local and remote MCP server editing with connection tests
  and global or project scope; forms for project instructions, references, slash commands,
  language servers, formatters, and web search.
- **Ignore external instructions.** Skip automatic loading of `AGENTS.md`, `CLAUDE.md`, and
  configured instruction files and URLs. Enable it from Project Configuration or from the
  composer permission menu for an individual session. A project setting applies to all of
  its sessions.
- **Composer and settings.** Context-window usage ring, Token Saver controls, sampling profiles,
  independent chat and composer widths, a theme editor and presets in Appearance, and effective
  permission rules in Policies & approvals.

### Visibility and privacy

- **Trajectory.** A session panel lists model calls with their status, duration, provider,
  and model. Expand a call to see provider usage, cache reads and writes, and estimated tokens
  for each source of context. Manage recording and open the local records folder in
  **Settings → Context → Trajectory**.
- **Session Audit.** Open the magnifying glass with a check mark in the composer to review the
  available session history and tool evidence in a separate, read-only model context. The report
  separates confirmed discrepancies from unverified claims and links back to recorded sources.
  Audit requires Trajectory recording. **Settings → Audit** lets you use the session model or
  pick a dedicated model by provider and search within its catalog.
- **Review a turn.** Open a completed turn’s changed files and add a comment to the draft from
  a specific line of its diff. The quote preserves the line as it appeared in that turn.
- **Usage.** Provider and model views show tokens, costs, and recent activity.
- **RSH-specific privacy defaults.** OpenTelemetry export is disabled, and the client does not
  update from the stock OpenCode or Rune release feeds.

## Repository map

| Directory | Component |
| --- | --- |
| [packages/desktop](packages/desktop/) | Native macOS client, composer, and settings plugins |
| [packages/cli and packages/core](packages/cli/) | OpenCode fork with the gateway, CLI/TUI, and configuration APIs |
| [graph-memory](graph-memory/) | ARM64 Graph Memories and Dreaming worker |
| [docs](docs/) | Design notes for the current implementation |

## Development

See the [RSH macOS build instructions](docs/rsh/macos-build.md) for the gateway, native app, browser and memory worker. The [release notes archive](docs/rsh/releases/) records the earlier RSH releases.

## Installing on macOS

Download the DMG from the [latest release](https://github.com/q-a-z/opencode-rsh/releases/latest),
open it, and copy OpenCode RSH to Applications. If macOS says the DMG or app was **“Not Opened”**,
try opening it once, then go to **System Settings → Privacy & Security → Open Anyway** and confirm
**Open**. If the warning appears again when you first launch the copied app, repeat those steps
for the app. See [Apple's instructions](https://support.apple.com/en-us/102445) for this per-app
override; there is no need to disable Gatekeeper globally.

The current release is signed ad hoc and is **not notarized by Apple**. Its signature checks file
integrity but does not identify a verified developer. Only use the override if you trust this
repository and the downloaded release. The [v0.0.30 release notes](https://github.com/q-a-z/opencode-rsh/releases/tag/v0.0.30)
list SHA-256 checksums for the DMG and ZIP. Future releases need Developer ID signing and Apple
notarization to open without this warning.

Why the extra click? I'm too greedy to pay Apple $99/year for the Developer Program, so use
**Open Anyway** in Privacy & Security for this release.

Versions earlier than 0.0.20 need a one-time manual installation before they can use this
repository's in-app updater.

## Token Saver

Open **Token Saver** from the leaf icon in the composer. Options apply to the current session.
Use **Start new threads like this** to save the combination for new drafts, or **Turn all off**
to clear the active options.

| Option | What it does |
| --- | --- |
| **Caveman** | Asks the model for concise prose while retaining facts, identifiers and warnings. |
| **Lean code** | Asks the model to skip redundant comments and boilerplate while keeping required documentation and error handling. |
| **Quiet tools** | Folds older text results from `read`, `glob` and `grep` after the next user message. Current results remain available. |
| **RTK compression** | Uses Rust Token Killer for supported simple commands, such as `git status`, `git log`, `git diff`, `git show`, `rg` and `ls`. Install RTK where the RSH gateway runs and make its binary available on the gateway's PATH. |
| **Turn output budget** | Retains up to 8 KiB of text from tool results for the current turn. The model can call `search_logs` to find text in the current session's saved output and available shell logs. |

The turn budget is off by default. It affects the model's request, while the original history
and any captured shell files stay available under their existing retention rules. RTK uses
the existing RSH shell approval checks. The gateway checks both the original and the rewritten
command. The two style options add session guidance to the model request. The built-in System,
Harness and Policy templates are unchanged.

## Releases and updates

The macOS app checks the latest stable published release of this repository, tagged `v<version>`
(for example, `v0.0.30`). A newer release must include
`OpenCode-RSH-<version>-macos-arm64-RSH.zip`; GitHub's SHA-256 asset digest is checked before
installation. The updater also checks the app's bundle ID, version and code signature before
replacing the installed bundle. A ready RSH update installs automatically when the app quits and
is used on the next launch; the user can also choose to restart into it immediately. The matching
DMG remains available for manual installation.
The [packaging script](packages/desktop/scripts/package-rsh-macos.sh) produces both files. Updates from OpenCode Rune
or OpenCode are incorporated through reviewed source changes, not downloaded directly by the app.
