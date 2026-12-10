import os from "os"
import path from "path"

const home = os.homedir()
// The bases each root directory sits in. `cache`, `config` and `state` follow the XDG base directory
// spec. `data` does not: the fork keeps it directly in the home directory (`~/opencode-rsh`) so the
// sessions, snapshots and logs a user is told to attach are findable in the Finder. `XDG_DATA_HOME`
// still wins, which is how tests and non-standard installs keep it somewhere else.
const bases = {
  data: process.env.XDG_DATA_HOME || home || undefined,
  cache: process.env.XDG_CACHE_HOME || (home ? path.join(home, ".cache") : undefined),
  config: process.env.XDG_CONFIG_HOME || (home ? path.join(home, ".config") : undefined),
  state: process.env.XDG_STATE_HOME || (home ? path.join(home, ".local", "state") : undefined),
}

/** The directories that root opencode's global paths. */
export function roots(app: string) {
  return {
    data: path.join(bases.data!, app),
    cache: path.join(bases.cache!, app),
    config: path.join(bases.config!, app),
    state: path.join(bases.state!, app),
    tmp: path.join(os.tmpdir(), app),
  }
}
