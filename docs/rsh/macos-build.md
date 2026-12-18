# Build OpenCode RSH on macOS Apple silicon

RSH release versions and upstream OpenCode versions are independent. Set the RSH version explicitly and retain the OpenCode version used for the gateway. Run these commands from the repository root on Apple silicon with Bun, Rust, the Xcode command line tools and the pinned CEF package available.

## Build the gateway and memory worker

```sh
export OPENCODE_VERSION=2.6.1 OPENCODE_CHANNEL=latest
export OPENCODE_TARGET=darwin-arm64
bun install --frozen-lockfile
bun run packages/cli/script/build.ts --single --skip-install --skip-web-ui --outdir="$PWD/target/rsh-cli"
cargo build --manifest-path graph-memory/Cargo.toml --release --locked
```

Set `ORT_LIB_PATH` before compiling the worker if using an existing ONNX Runtime installation. The app expects the ARM64 worker and a directory containing `model_int8.onnx` and `tokenizer.json` for multilingual MiniLM L12 v2.

## Build the app and archives

Set `OPENCODE_RUNE_VERSION` to the intended RSH release version before running the following commands. Set `CEF_PATH` to the matching CEF directory if the runtime is already present.

```sh
export OPENCODE_RUNE_BUILD_CHANNEL=local
export OPENCODE_RUNE_BUNDLE_ID=ai.opencode-rsh
export OPENCODE_RUNE_URL_SCHEME=opencode-rsh
export OPENCODE_RUNE_EMBED_PLUGINS=1
export OPENCODE_RUNE_PROFILE=release-thin
export OPENCODE_RUNE_PGO_USE=0
export OPENCODE_RUNE_COMMIT="$(git rev-parse HEAD)"
export OPENCODE_RSH_CLI_BINARY="$PWD/target/rsh-cli/cli-darwin-arm64/bin/opencode"
export OPENCODE_RSH_MEMORY_BINARY="$PWD/graph-memory/target/release/opencode-rsh-memory"
export OPENCODE_RSH_MEMORY_MODEL=/absolute/path/to/multilingual-minilm-l12-v2
repo="$(pwd)"
(cd packages/desktop && bash apps/desktop/scripts/build-app.sh "$repo/target/rsh-bundle")
bash packages/desktop/scripts/package-rsh-macos.sh "$repo/target/rsh-bundle/OpenCode RSH.app" "$repo/target/rsh-release"
```

The packaging script produces a DMG, the exact versioned ZIP name consumed by the GitHub updater, and SHA-256 checksums. The app and image use ad hoc signatures. The DMG workflow requires access to macOS DiskImages devices and should run from a native terminal.

Before publishing, open both packages and exercise the app on a separate profile. Verify the update from the last stable RSH using the signed ZIP and its matching digest. Use the same profile to check the gateway, migrated preferences and sessions, Graph Memories, and HTML opened from history.
