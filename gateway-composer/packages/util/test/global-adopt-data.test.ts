import { describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { pathToFileURL } from "url"

const module = pathToFileURL(path.join(import.meta.dir, "../src/global.ts")).href

/** The product's data directory in a child process whose home is `home`, with XDG unset. */
function adopt(home: string) {
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "-e",
      `const { Global } = await import(${JSON.stringify(module)}); console.log(JSON.stringify({ moved: await Global.adoptLegacyData(), data: Global.Path.data, home: ${JSON.stringify(home)} }))`,
    ],
    env: {
      ...process.env,
      XDG_DATA_HOME: "",
      ...(process.platform === "win32" ? { USERPROFILE: home } : { HOME: home }),
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  return JSON.parse(result.stdout.toString()) as { moved: boolean; data: string; home: string }
}

describe("adopting the data directory an older build used", () => {
  test("moves the tree into the home directory and links the old path", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-adopt-"))
    const previous = path.join(home, ".local", "share", "opencode-rsh")
    fs.mkdirSync(path.join(previous, "log"), { recursive: true })
    fs.writeFileSync(path.join(previous, "opencode.db"), "sessions")

    const moved = adopt(home)

    expect(moved.moved).toBe(true)
    expect(moved.data).toBe(path.join(home, "opencode-rsh"))
    expect(fs.readFileSync(path.join(moved.data, "opencode.db"), "utf8")).toBe("sessions")
    expect(fs.existsSync(path.join(moved.data, "log"))).toBe(true)
    // A build still resolving the XDG path lands on the same files instead of starting an empty store.
    expect(fs.readlinkSync(previous)).toBe(moved.data)
    fs.rmSync(home, { recursive: true, force: true })
  })

  test("leaves an install that already has a data directory alone", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-adopt-keep-"))
    const previous = path.join(home, ".local", "share", "opencode-rsh")
    const current = path.join(home, "opencode-rsh")
    fs.mkdirSync(path.join(previous, "log"), { recursive: true })
    fs.mkdirSync(current, { recursive: true })
    fs.writeFileSync(path.join(current, "opencode.db"), "newer")

    const kept = adopt(home)

    expect(kept.moved).toBe(false)
    expect(fs.existsSync(previous)).toBe(true)
    expect(fs.readFileSync(path.join(current, "opencode.db"), "utf8")).toBe("newer")
    fs.rmSync(home, { recursive: true, force: true })
  })

  test("does nothing when XDG_DATA_HOME chose the location", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-adopt-xdg-"))
    const previous = path.join(home, ".local", "share", "opencode-rsh")
    fs.mkdirSync(previous, { recursive: true })
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        "-e",
        `const { Global } = await import(${JSON.stringify(module)}); console.log(await Global.adoptLegacyData())`,
      ],
      env: {
        ...process.env,
        XDG_DATA_HOME: path.join(home, "chosen"),
        ...(process.platform === "win32" ? { USERPROFILE: home } : { HOME: home }),
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    expect(result.stdout.toString().trim()).toBe("false")
    expect(fs.existsSync(previous)).toBe(true)
    fs.rmSync(home, { recursive: true, force: true })
  })
})
