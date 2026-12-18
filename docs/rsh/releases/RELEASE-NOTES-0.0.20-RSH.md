# OpenCode RSH 0.0.20

## Changes

- The About page identifies OpenCode RSH as an independent project and links to its GitHub repository.
- Feedback and bug reports open issues in `q-a-z/opencode-rsh`.
- RSH builds check the latest stable GitHub Release of that repository. When a newer version is available, the app downloads the matching macOS ARM64 ZIP, checks its size and SHA-256 digest, verifies the bundle ID, version, and code signature, and replaces the installed app on quit or when the user chooses to restart into the update.
- The packaging script produces both a DMG for manual installation and the ZIP required by the updater.

## Release assets

Publish both `OpenCode-RSH-0.0.20-macos-arm64-RSH.dmg` and `OpenCode-RSH-0.0.20-macos-arm64-RSH.zip` under a stable `v0.0.20` release. The app expects the exact ZIP name and GitHub's SHA-256 asset digest. Install this version manually once if upgrading from an earlier RSH build; those builds did not have the GitHub updater enabled.

These builds are ad hoc signed and are not notarized. The ZIP digest is provided by GitHub release metadata, and the ad hoc code signature checks integrity rather than publisher identity.

## Opening on macOS

Open the DMG and copy OpenCode RSH to Applications. If macOS says the DMG or app was **“Not Opened”**, try opening it once, then go to **System Settings → Privacy & Security → Open Anyway** and confirm **Open**. If the copied app is blocked on first launch, repeat those steps for the app. Follow [Apple's per-app instructions](https://support.apple.com/en-us/102445); do not disable Gatekeeper globally. Use this override only if you trust this repository and the downloaded release. A Developer ID signature and Apple notarization are needed to remove this warning in future releases.

Why the extra click? I'm too greedy to pay Apple $99/year for the Developer Program, so use **Open Anyway** in Privacy & Security for this release.

## SHA-256

- DMG: `3fb1d1ccd39bb396cec0386eadd7cea0f743fb3f7fd14ffe04a890c0fc5e329c`
- ZIP: `99be1a5b95b49b214f4c33a120e9a9c6d1ecdca5fac98f27e4a9ec4b020f6238`
