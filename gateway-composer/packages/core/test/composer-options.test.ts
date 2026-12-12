import { describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { compressedCommand, effect, read, sampling, system, workspaceCommand } from "@opencode/core/session/composer-options"

describe("ComposerOptions", () => {
  test.skipIf(process.platform === "win32")("accepts an RTK rewrite for host approval and ignores a denied rewrite", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rsh-rtk-"))
    try {
      for (const status of [3, 2]) {
        await writeFile(path.join(root, "rtk"), `#!/bin/sh\nprintf 'rtk git status'\nexit ${status}\n`, { mode: 0o700 })
        expect(await compressedCommand("git status", { PATH: root }))
          .toBe(status === 3 ? "rtk git status" : "git status")
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("reads the block a client stores on session metadata", () => {
    // This is the shape rune's composer writes, profile fields included.
    const composer = {
      permission: "plan",
      sampling: "precise",
      samplingProfile: { id: "focus", name: "Focus", temperature: 0.25, topP: 0.9 },
      caveman: true,
      quietTools: false,
    }

    expect(read({ rshComposer: composer })).toMatchObject(composer)
    expect(sampling(read({ rshComposer: composer }))).toEqual({ temperature: 0.25, topP: 0.9 })
    expect(system(read({ rshComposer: composer }))).toContain("read-only")
  })

  test("ignores a metadata block that is not the composer shape", () => {
    expect(read({})).toEqual({})
    expect(read(null)).toEqual({})
    expect(read({ rshComposer: "plan" })).toEqual({})
    // A value outside the endpoint's own enums is dropped whole, the way the typed payload rejects it.
    expect(read({ rshComposer: { permission: "plann" } })).toEqual({})
    expect(read({ rshComposer: { sampling: "creative", caveman: "yes" } })).toEqual({})
    expect(read({ rshComposer: { samplingProfile: { temperature: 9, topP: 0.5 } } })).toEqual({})
    expect(sampling({})).toEqual({})
  })

  test("keeps the named sampling profiles and drops the default choice", () => {
    expect(sampling({ sampling: "balanced" })).toEqual({ temperature: 0.7, topP: 0.95 })
    expect(sampling({ sampling: "default" })).toEqual({})
  })

  test("applies the permission mode over the resolved policy effect", () => {
    expect(effect({ permission: "plan" }, "read", "allow")).toBe("allow")
    expect(effect({ permission: "plan" }, "edit", "allow")).toBe("deny")
    expect(effect({ permission: "plan" }, "edit", "deny")).toBe("deny")
    expect(effect({ permission: "ask" }, "grep", "allow")).toBe("allow")
    expect(effect({ permission: "ask" }, "edit", "allow")).toBe("ask")
    expect(effect({ permission: "auto" }, "edit", "ask")).toBe("allow")
    expect(effect({ permission: "auto" }, "shell", "ask")).toBe("ask")
    expect(effect({ permission: "full" }, "edit", "ask")).toBe("allow")
    expect(effect({}, "edit", "ask")).toBe("ask")
  })

  test("confines the wrapped shell to the workspace and the approved working directory", () => {
    const command = workspaceCommand(
      { workspace: "/Users/me/Project A", directory: "/Volumes/other/repo", scratch: "/tmp/build dir" },
      "/bin/zsh",
      ["-c", "printf x > out.txt"],
    )
    expect(command.startsWith("exec ")).toBe(true)
    // Every argument is quoted, so a path with a space reaches sandbox-exec as one value.
    expect(command).toContain("'-D' 'WORKSPACE=/Users/me/Project A'")
    expect(command).toContain("'-D' 'DIRECTORY=/Volumes/other/repo'")
    expect(command).toContain("'-D' 'SCRATCH=/tmp/build dir'")
    expect(command).toContain("'/bin/zsh' '-c' 'printf x > out.txt'")
    // Every parameter is read by the profile, otherwise sandbox-exec rejects the command before it spawns.
    expect(command).toContain('(allow file-write* (subpath (param "WORKSPACE")))')
    expect(command).toContain('(allow file-write* (subpath (param "DIRECTORY")))')
    expect(command).toContain('(allow file-write* (subpath (param "SCRATCH")))')
    expect(command).toContain("(deny file-write*)")
  })
})
