import path from "node:path"

export type Channel = "local" | "dev" | "beta" | "prod"

// The fork's own identity, exported because the packaging scripts (`electron-builder.config.ts`,
// `script/copy-metainfo.ts`, `script/dev.ts`, `script/dev-electron.ts`) must agree with the running
// app: `appID` is the LaunchServices bundle id, the Windows registry key and the `.desktop` file, and
// `appName` is what Electron names the userData directory with. Under upstream's values a local build
// of this app shares a profile, a launcher and a URL scheme with an installed upstream OpenCode.
export const appNames: Record<Channel, string> = {
  local: "OpenCode RSH Dev",
  dev: "OpenCode RSH Dev",
  beta: "OpenCode RSH Beta",
  prod: "OpenCode RSH",
}

export const appIDs: Record<Channel, string> = {
  local: "ai.opencode-rsh.desktop.dev",
  dev: "ai.opencode-rsh.desktop.dev",
  beta: "ai.opencode-rsh.desktop.beta",
  prod: "ai.opencode-rsh.desktop",
}

/** The deep-link scheme the app registers, matching the Rust client's (`OPENCODE_RUNE_URL_SCHEME`). */
export const appScheme = "opencode-rsh"

// Unpackaged dev runs keep the dev profile directory (`appID`), but use a separate Windows
// AppUserModelID: Electron writes a Start Menu `Electron.lnk` with the active AUMID on the first
// toast, which would otherwise shadow the installed OpenCode Dev shortcut and route its toast
// clicks to bare `electron.exe`.
const LOCAL_APP_USER_MODEL_ID = "ai.opencode-rsh.desktop.local"

export function resolveIdentity(channel: Channel, packaged: boolean) {
  return {
    appName: packaged ? appNames[channel] : appNames.local,
    appID: packaged ? appIDs[channel] : appIDs.dev,
    appUserModelID: packaged ? appIDs[channel] : LOCAL_APP_USER_MODEL_ID,
  }
}

export function isCollidingDevShortcut(
  shortcut: { readonly appUserModelId?: string; readonly target: string },
  appUserModelID: string,
  execPath: string,
) {
  if (!shortcut.appUserModelId) return false

  if (shortcut.appUserModelId.toLowerCase() !== appUserModelID.toLowerCase()) return false

  return path.win32.normalize(shortcut.target).toLowerCase() !== path.win32.normalize(execPath).toLowerCase()
}
