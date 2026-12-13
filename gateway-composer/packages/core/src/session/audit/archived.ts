import { constants } from "node:fs"
import { open, realpath } from "node:fs/promises"
import path from "node:path"
import { Shell } from "../../shell.js"
import { ToolOutput } from "../../tool-output.js"

const MAX_LOG_BYTES = 2 * 1024 * 1024

async function load(directory: string, basename: string) {
  // The directory is fixed by the gateway. Reject symlinks, special files, and paths outside it.
  const real = await realpath(directory).catch(() => undefined)
  if (!real) return
  const file = await open(path.join(real, basename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch(() => undefined)
  if (!file) return
  try {
    const stat = await file.stat()
    if (!stat.isFile()) return
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_LOG_BYTES))
    let used = 0
    while (used < buffer.length) {
      const row = await file.read(buffer, used, buffer.length - used, used)
      if (!row.bytesRead) break
      used += row.bytesRead
    }
    return { text: buffer.toString("utf8", 0, used), limited: used < stat.size }
  } finally {
    await file.close()
  }
}

export function toolArchive(data: string, stored: unknown) {
  if (typeof stored !== "string") return
  const directory = path.resolve(data, ToolOutput.DIRECTORY)
  const name = path.basename(stored)
  if (path.dirname(stored) !== directory || !/^tool_[0-9a-f]{12}[\da-zA-Z]*$/u.test(name)) return
  return load(directory, name)
}

export function shellArchive(data: string, project: string, shellID: unknown) {
  if (typeof shellID !== "string" || !/^sh_[\da-zA-Z]+$/u.test(shellID) || !/^[\w-]+$/u.test(project)) return
  return load(path.join(data, Shell.DIRECTORY, project), shellID + ".out")
}
