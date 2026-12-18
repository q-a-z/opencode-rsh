# OpenCode RSH 0.0.23

12 December 2026 · gateway `2.4.5-rsh.18`

## Token Saver

- **Turn output budget** is an optional session setting, off by default. It keeps up to 8 KiB of tool result text in the current turn's model context and prioritizes recent results and errors. The model can use `search_logs` to look up fragments of the current session's saved output, including captured shell files that remain on disk after their process record is gone.
- **RTK compression** now accepts RTK 1.3.0's rewrite status when approval is left to the host. Both the original and rewritten commands pass through RSH permission checks. In a local `git status` fixture, the output dropped from 185 bytes to 19 while retaining the branch and changed filename.
- **Token Saver menu.** The menu shows all five options and **Turn all off** at the tested desktop size. **Start new threads like this** copies the current configuration to new drafts.
- The built-in System, Harness and Policy templates are unchanged. Caveman and Lean code retain their existing guidance, and Quiet tools still folds older routine results after the next user message.

## Verification

A local fixture ran 24 diagnostic commands in one turn. Across 26 model requests, estimated input volume fell from 785,345 to 287,556 tokens (63.4%). The budgeted run found the original error on line 3,401 of the first full log. These are fixture estimates based on request size. Model billing and cache effects vary by provider.

Desktop checks covered all five switches, preset inheritance and clearing the active options. The release passed 341 gateway tests, 10 memory-worker tests and 11 desktop guardrails.

## macOS Apple Silicon

Use the DMG for manual installation. The ZIP is used by the in-app updater. The app is signed ad hoc and has no Apple notarization. See the [installation instructions](https://github.com/q-a-z/opencode-rsh#installing-on-macos).

The packaged app passed the macOS launch and signature checks. DMG and ZIP integrity checks passed, and the archive contains no user memory stores or logs.

## SHA-256

- DMG — `0978319a112e12454a59fbf7480779960837375c1244dc1ce459575f4142c950`
- ZIP — `a107f006a78983e95a578e02679aaf985eed20de4e0940f16f8a2ee57305509f`
