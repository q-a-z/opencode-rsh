# OpenCode RSH 0.0.28

13 December 2026 · gateway `2.4.5-rsh.20`

## Session Audit

- Click the magnifying glass with a check mark in the composer to open **Audit**, then choose **Run audit**. Audit reviews the available conversation and recorded tool evidence in a separate, read-only model context.
- The report lists confirmed discrepancies and unverified claims separately. Evidence links jump to the corresponding message or tool call. The report also calls out gaps in the available evidence.
- **Settings → Audit** offers **Session model** and **Dedicated model**. For a dedicated model, choose a provider first, then search its models by name or ID.

## Trajectory and local gateway

- **Settings → Context → Trajectory** lets you control recording and open the local records folder. If recording is off, Audit explains the requirement and links to the settings.
- The app bundles gateway `2.4.5-rsh.20`. Its new version lets the desktop replace an older running local gateway during startup. When connected to an external gateway that lacks Audit, the panel explains that the gateway needs an update.

## Install or update

Download the DMG for a fresh macOS Apple Silicon install. Existing RSH installs use the ZIP through the in-app updater. The app is ad hoc signed. See the [macOS installation instructions](https://github.com/q-a-z/opencode-rsh#installing-on-macos).

## SHA-256

- DMG — `06f1cd30d4b434812e63346e725cd6b1c0d94ce65a2f8e2d934d9da55f32d757`
- ZIP — `7c44f509810332c745f52d38991379ed3bb96632f5a7b597bf0a6afef27e925e`
