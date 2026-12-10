# OpenCode RSH

OpenCode RSH is an independent Apple Silicon desktop project developed at
[q-a-z/opencode-rsh](https://github.com/q-a-z/opencode-rsh). It combines a native client based on
[OpenCode Rune](https://github.com/anomalyco/opencode-rune), a gateway and CLI based on
[OpenCode](https://github.com/anomalyco/opencode), and a Graph Memories worker. The upstream
projects retain their own identities and licenses; this repository is not a GitHub fork of either.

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
