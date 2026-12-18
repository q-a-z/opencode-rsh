import os from "os"
import path from "path"

const home = os.homedir()
/** The directories that root opencode's global paths. */
export function roots(app: string) {
  const profile = path.join(home, `.${app}`)
  const root = (override: string | undefined, part: string) =>
    override ? path.join(override, app) : path.join(profile, part)
  return {
    data: root(process.env.XDG_DATA_HOME, "data"),
    cache: root(process.env.XDG_CACHE_HOME, "cache"),
    config: root(process.env.XDG_CONFIG_HOME, "config"),
    state: root(process.env.XDG_STATE_HOME, "state"),
    tmp: path.join(os.tmpdir(), app),
  }
}
