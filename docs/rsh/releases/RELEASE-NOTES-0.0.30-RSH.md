# OpenCode RSH 0.0.30

16 December 2026 · gateway `2.4.5-rsh.20`

## Fixed

- Closing the last desktop window exits RSH and stops its managed local gateway and background workers. This also applies if the gateway is still starting. Closing one of several windows keeps the app and gateway running.
- The **Keep running in the background** setting applies when you choose **Quit**. Closing the last window stops the managed local service even when that setting is enabled.

## Install or update

Download the DMG for a fresh macOS Apple Silicon install. Existing RSH installations use the ZIP through the in-app updater. The app is ad hoc signed. See the [macOS installation instructions](https://github.com/q-a-z/opencode-rsh#installing-on-macos).

## SHA-256

- DMG — `3e1e57e76ee5464fcfc2607e0913ea3bf17b807bef23225ff1ea56a4412ae52a`
- ZIP — `9d1bd5f2b4c5006791c7136b7663624bb686e5d2529a201783bbae95d8fbe80d`
