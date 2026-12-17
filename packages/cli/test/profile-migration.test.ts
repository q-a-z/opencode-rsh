import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

const migration = pathToFileURL(path.resolve(import.meta.dir, "../src/services/profile-migration.ts")).href

function run(home: string, extra: Record<string, string> = {}) {
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: "",
    XDG_DATA_HOME: "",
    XDG_STATE_HOME: "",
    XDG_CACHE_HOME: "",
    OPENCODE_CONFIG_DIR: "",
    NO_PROXY: "127.0.0.1",
    no_proxy: "127.0.0.1",
    ...extra,
  }
  return Bun.spawn({
    cmd: [process.execPath, "-e", `const { migrateProfile } = await import(${JSON.stringify(migration)}); await migrateProfile()`],
    env,
    stdout: "pipe",
    stderr: "pipe",
  })
}

test("moves gateway data, state and cache and reports settings conflicts once", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "rsh-profile-"))
  try {
    const profile = path.join(home, ".opencode-rsh")
    const legacy = path.join(home, ".config", "opencode-rsh")
    const files = {
      [path.join(legacy, "opencode-rsh.jsonc")]: "old",
      [path.join(legacy, "skills", "example", "SKILL.md")]: "legacy skill",
      [path.join(profile, "config", "opencode-rsh.jsonc")]: "new",
      [path.join(profile, "workspace", "run")]: "workspace",
      [path.join(home, "opencode-rsh", "opencode.db")]: "sessions",
      [path.join(home, "opencode-rsh", "log", "opencode.log")]: "log",
      [path.join(home, "opencode-rsh", "rsh-insights", "memory.db")]: "memory",
      [path.join(home, ".local", "state", "opencode-rsh", "pty", "history")]: "terminal",
      [path.join(home, ".cache", "opencode-rsh", "bin", "helper")]: "cache",
    }
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, text)
    }
    const first = run(home)
    const report = await new Response(first.stderr).text()
    expect(await first.exited, report).toBe(0)
    expect(report).toContain("opencode-rsh.jsonc")
    const entries = [
      ["config/opencode-rsh.jsonc", "new"],
      ["config/skills/example/SKILL.md", "legacy skill"],
      ["workspace/run", "workspace"],
      ["data/opencode.db", "sessions"],
      ["data/log/opencode.log", "log"],
      ["data/rsh-insights/memory.db", "memory"],
      ["state/pty/history", "terminal"],
      ["cache/bin/helper", "cache"],
    ]
    for (const [file, text] of entries) expect(await readFile(path.join(profile, file), "utf8")).toBe(text)
    expect(await readFile(path.join(legacy, "opencode-rsh.jsonc"), "utf8")).toBe("old")
    await writeFile(path.join(legacy, "another.json"), "legacy is no longer imported")
    const second = run(home)
    expect(await new Response(second.stderr).text()).toBe("")
    expect(await second.exited).toBe(0)
    expect(await Bun.file(path.join(profile, "config", "another.json")).exists()).toBe(false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("stops a verified legacy server before relocating session data", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "rsh-profile-server-"))
  const app = Bun.spawn({
    cmd: [process.execPath, "-e", `
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
        if (request.headers.get("authorization") !== "Basic " + btoa("opencode:fixture"))
          return new Response(null, { status: 401 })
        return Response.json({ pid: process.pid, version: "fixture" })
      } })
      console.log(server.port)
      process.on("SIGTERM", () => { server.stop(true); process.exit(0) })
    `],
    stdout: "pipe",
    stderr: "pipe",
  })
  try {
    const reader = app.stdout.getReader()
    const { value } = await reader.read()
    const port = Number(new TextDecoder().decode(value).trim())
    reader.releaseLock()
    expect(port).toBeGreaterThan(0)
    const state = path.join(home, ".local", "state", "opencode-rsh")
    const data = path.join(home, "opencode-rsh")
    await mkdir(state, { recursive: true })
    await mkdir(data)
    await writeFile(path.join(state, "service.json"), JSON.stringify({
      pid: app.pid, version: "fixture", url: `http://127.0.0.1:${port}`, password: "fixture",
    }))
    await writeFile(path.join(data, "opencode.db"), "old sessions")
    const moving = run(home)
    const report = await new Response(moving.stderr).text()
    expect(await moving.exited, report).toBe(0)
    expect(await app.exited).toBe(0)
    expect(await readFile(path.join(home, ".opencode-rsh", "data", "opencode.db"), "utf8")).toBe("old sessions")
    expect(await Bun.file(path.join(home, ".opencode-rsh", "state", "service.json")).exists()).toBe(false)
  } finally {
    app.kill()
    await app.exited
    await rm(home, { recursive: true, force: true })
  }
})

test("keeps an explicit profile and refuses to replace an existing session database", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "rsh-profile-existing-"))
  try {
    const oldData = path.join(home, ".local", "share", "opencode-rsh")
    const newData = path.join(home, ".opencode-rsh", "data")
    await mkdir(oldData, { recursive: true })
    await mkdir(newData, { recursive: true })
    await writeFile(path.join(oldData, "opencode.db"), "older database")
    await writeFile(path.join(newData, "opencode.db"), "newer database")
    const explicit = run(home, { XDG_DATA_HOME: path.join(home, "explicit-data") })
    expect(await explicit.exited, await new Response(explicit.stderr).text()).toBe(0)
    const defaultRun = run(home)
    const report = await new Response(defaultRun.stderr).text()
    expect(await defaultRun.exited).not.toBe(0)
    expect(report).toContain("Both profile directories contain data")
    expect(await readFile(path.join(oldData, "opencode.db"), "utf8")).toBe("older database")
    expect(await readFile(path.join(newData, "opencode.db"), "utf8")).toBe("newer database")
    await rm(newData, { recursive: true })
    const retry = run(home)
    expect(await retry.exited, await new Response(retry.stderr).text()).toBe(0)
    expect(await readFile(path.join(newData, "opencode.db"), "utf8")).toBe("older database")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
