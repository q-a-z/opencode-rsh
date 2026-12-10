import path from "path"
import fs from "fs"
import os from "os"
import { Context, Effect, Layer } from "effect"
// XDG on runtimes with a home directory; one tmp-rooted directory on workerd.
// The variants resolve through the `workerd` bundle condition, like the
// native-module stubs, so no runtime sniffing happens here.
import { roots } from "#global-roots"
import { Flock } from "./flock.js"
import { makeGlobalNode } from "./effect/app-node.js"
import { name } from "./product.js"

const { data, cache, config, state, tmp } = roots(name)

const paths = {
  get home() {
    return process.env.OPENCODE_TEST_HOME ?? os.homedir()
  },
  data,
  bin: path.join(cache, "bin"),
  log: path.join(data, "log"),
  repos: path.join(data, "repos"),
  cache,
  config,
  state,
  tmp,
}

export const Path = paths

Flock.setGlobal({ state })

export class Service extends Context.Service<Service, Interface>()("@opencode/Global") {}

export interface Interface {
  readonly home: string
  readonly data: string
  readonly cache: string
  readonly config: string
  readonly state: string
  readonly tmp: string
  readonly bin: string
  readonly log: string
  readonly repos: string
}

export function make(input: Partial<Interface> = {}): Interface {
  // The acquired service canonicalizes default tmp; use it instead of Path.tmp for path comparisons.
  return {
    home: Path.home,
    data: Path.data,
    cache: Path.cache,
    config: Path.config,
    state: Path.state,
    tmp: input.tmp ?? Path.tmp,
    bin: Path.bin,
    log: Path.log,
    repos: Path.repos,
    ...input,
  }
}

/**
 * Builds before this change kept the data directory under XDG (`~/.local/share/opencode-rsh`). Adopt the
 * old tree the first time a process starts on the new default, so an upgraded install keeps its sessions
 * instead of opening an empty list, and leave a link at the old path so a build that still resolves the
 * XDG location reads and writes the same files rather than starting a second store. An explicitly set
 * `XDG_DATA_HOME` means the caller chose a location, so nothing moves there.
 */
export async function adoptLegacyData() {
  const directory = os.homedir()
  if (!directory || process.env.XDG_DATA_HOME) return false
  const previous = path.join(directory, ".local", "share", name)
  if (previous === Path.data || fs.existsSync(Path.data) || !fs.existsSync(previous)) return false
  await fs.promises.mkdir(path.dirname(Path.data), { recursive: true })
  // Two processes can start at once (Desktop spawns the server); the loser finds the new path taken.
  try {
    await fs.promises.rename(previous, Path.data)
  } catch {
    return false
  }
  await fs.promises.symlink(Path.data, previous).catch(() => undefined)
  return true
}
const acquire = (input: Partial<Interface>) =>
  Effect.gen(function* () {
    const service = Service.of(make(input))
    // Data has to be in place before anything below it is created.
    yield* Effect.promise(() => adoptLegacyData())
    yield* Effect.promise(() =>
      Promise.all(
        [service.data, service.config, service.state, service.log, service.bin, service.repos, service.tmp].map(
          (directory) => fs.promises.mkdir(directory, { recursive: true }),
        ),
      ),
    )
    const canonicalTmp = yield* Effect.promise(() => fs.promises.realpath(service.tmp))
    return Service.of({ ...service, tmp: input.tmp ?? canonicalTmp })
  })

const layer = Layer.effect(
  Service,
  Effect.suspend(() => acquire({ config: process.env.OPENCODE_CONFIG_DIR ?? Path.config })),
)

export const node = makeGlobalNode({ service: Service, layer: layer, deps: [] })

export const layerWith = (input: Partial<Interface>) => Layer.effect(Service, acquire(input))

export * as Global from "./global.js"
