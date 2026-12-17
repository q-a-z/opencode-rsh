import { constants } from "node:fs"
import { chmod, copyFile, link, lstat, mkdir, readFile, readdir, readlink, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { stopForProfileMigration } from "@opencode/client/service"
import { Flock } from "@opencode/util/flock"
import { Global } from "@opencode/util/global"
import { name } from "@opencode/util/product"

function hasCode(error: unknown, code: string) {
  return typeof error === "object" && error !== null && "code" in error && error.code === code
}

async function entry(file: string) {
  return lstat(file).catch((error: unknown) => {
    if (!hasCode(error, "ENOENT")) throw error
  })
}

async function copyConfig(from: string, to: string, conflicts: string[], relative = "") {
  const source = await lstat(from)
  const target = await entry(to)
  if (source.isDirectory() && (!target || target.isDirectory())) {
    await mkdir(to, { mode: 0o700 }).catch((error: unknown) => {
      if (!hasCode(error, "EEXIST")) throw error
    })
    for (const child of await readdir(from)) {
      await copyConfig(path.join(from, child), path.join(to, child), conflicts, path.join(relative, child))
    }
    return
  }
  if (target) {
    if (source.isFile() && target.isFile() && source.size === target.size
        && (await readFile(from)).equals(await readFile(to))) return
    if (source.isSymbolicLink() && target.isSymbolicLink()
        && path.resolve(path.dirname(from), await readlink(from)) === path.resolve(path.dirname(to), await readlink(to))) return
    conflicts.push(relative || ".")
    return
  }
  if (source.isSymbolicLink()) {
    await symlink(path.resolve(path.dirname(from), await readlink(from)), to)
    return
  }
  if (!source.isFile()) {
    conflicts.push(relative || ".")
    return
  }
  const temp = path.join(path.dirname(to), `.rsh-copy-${randomUUID()}`)
  try {
    await copyFile(from, temp, constants.COPYFILE_EXCL)
    await chmod(temp, source.mode & 0o777)
    await link(temp, to)
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error
    conflicts.push(relative)
  } finally {
    await rm(temp, { force: true })
  }
}

async function validateMove(from: string, to: string) {
  const source = await entry(from)
  if (!source?.isDirectory()) throw new Error(`Cannot relocate profile directory: ${from}`)
  const target = await entry(to)
  if (target && (!target.isDirectory() || (await readdir(to)).length > 0)) {
    throw new Error(`Both profile directories contain data: ${from} and ${to}`)
  }
}

async function stopRegistrations(state: string) {
  const stat = await entry(state)
  if (!stat?.isDirectory()) return
  for (const name of await readdir(state)) {
    if (/^service(?:-[a-zA-Z0-9._-]+)?\.json$/.test(name)) {
      const file = path.join(state, name)
      if ((await entry(file))?.isFile()) await stopForProfileMigration(file)
    }
  }
}

/** First launch of a CLI with the unified RSH profile, before opening any database or log. */
export async function migrateProfile() {
  const home = os.homedir()
  const profile = path.join(home, `.${name}`)
  const config = !process.env.OPENCODE_CONFIG_DIR && !process.env.XDG_CONFIG_HOME
    ? path.join(home, ".config", name) : undefined
  const state = process.env.XDG_STATE_HOME ? undefined : path.join(home, ".local", "state", name)
  const cache = process.env.XDG_CACHE_HOME ? undefined : path.join(home, ".cache", name)
  const previousData = path.join(home, name)
  const data = process.env.XDG_DATA_HOME ? undefined : (await entry(previousData))?.isDirectory()
    ? previousData : path.join(home, ".local", "share", name)
  const marker = path.join(profile, ".config-migration-v1.json")
  const moves = [
    { source: data, target: Global.Path.data, done: path.join(profile, ".data-migration-v1") },
    { source: state, target: Global.Path.state, done: path.join(profile, ".state-migration-v1") },
    { source: cache, target: Global.Path.cache, done: path.join(profile, ".cache-migration-v1") },
  ]
  const needsMove = async ({ source, done }: (typeof moves)[number]) =>
    source !== undefined && !(await entry(done)) && (await entry(source))?.isDirectory()
  const needsConfig = async () => config && !(await entry(marker)) && (await entry(config))?.isDirectory()
  if (!(await needsConfig()) && !(await Promise.all(moves.map(needsMove))).some(Boolean)) return
  await using _ = await Flock.acquire("profile-v1", { dir: path.join(profile, ".migration-lock") })

  const pending = []
  for (const { source, target, done } of moves) {
    if (!source || !(await needsMove({ source, target, done }))) continue
    await validateMove(source, target)
    pending.push({ source, target, done })
  }
  if (pending.some(({ target }) => target === Global.Path.data || target === Global.Path.state)) {
    await stopRegistrations(path.join(home, ".local", "state", name))
    if (process.env.XDG_STATE_HOME) await stopRegistrations(Global.Path.state)
  }
  for (const { source, target, done } of pending) {
    // On Windows an empty destination directory must be removed before its replacement.
    if (process.platform === "win32" && await entry(target)) await rmdir(target)
    await rename(source, target)
    await writeFile(done, "1\n", { mode: 0o600, flag: "wx" })
  }
  if (config && await needsConfig()) {
    const conflicts: string[] = []
    await copyConfig(config, Global.Path.config, conflicts)
    await writeFile(marker, JSON.stringify({ conflicts }) + "\n", { mode: 0o600, flag: "wx" })
    if (conflicts.length) {
      process.stderr.write(`RSH profile migration kept existing settings. Conflicts: ${conflicts.map((item) => JSON.stringify(item)).join(", ")}. See ${marker}\n`)
    }
  }
}
