import { Schema } from "effect"
import { which } from "../util/which.js"

const profiles = {
  precise: { temperature: 0.2, topP: 0.9 },
  balanced: { temperature: 0.7, topP: 0.95 },
  creative: { temperature: 1.15, topP: 1 },
} as const

// The composer block lives under `rshComposer` inside session metadata, which is a free-form JSON record: a
// draft session is created carrying it (rune's composer defaults) as well as patched through the typed
// endpoint, so nothing upstream guarantees this shape. It is checked here instead of cast, because
// `permission` decides whether an action runs without asking.
const Settings = Schema.Struct({
  permission: Schema.optionalKey(Schema.Literals(["plan", "ask", "auto", "full"])),
  sampling: Schema.optionalKey(Schema.Literals(["default", "precise", "balanced", "creative"])),
  samplingProfile: Schema.optionalKey(
    Schema.Struct({
      temperature: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
      topP: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    }),
  ),
  ignoreExternalInstructions: Schema.optionalKey(Schema.Boolean),
  caveman: Schema.optionalKey(Schema.Boolean),
  leanCode: Schema.optionalKey(Schema.Boolean),
  quietTools: Schema.optionalKey(Schema.Boolean),
  budgetToolOutput: Schema.optionalKey(Schema.Boolean),
  rtk: Schema.optionalKey(Schema.Boolean),
})

type Settings = Schema.Schema.Type<typeof Settings>

export function read(metadata: unknown): Settings {
  if (!metadata || typeof metadata !== "object" || !("rshComposer" in metadata)) return {}
  return Schema.is(Settings)(metadata.rshComposer) ? metadata.rshComposer : {}
}

export function sampling(options: Settings) {
  const custom = options.samplingProfile
  if (custom) return { temperature: custom.temperature, topP: custom.topP }
  const profile = options.sampling
  return profile && profile !== "default" ? profiles[profile] : {}
}

export function system(options: Settings): string {
  return [
    options.permission === "plan"
      ? "This session is read-only. Investigate and propose a plan without editing or executing commands."
      : "",
    options.caveman === true
      ? "Keep prose telegraphic and concise. Keep facts, code, identifiers, and warnings needed for correctness."
      : "",
    options.leanCode === true
      ? "When generating code, avoid boilerplate and comments that repeat the code. Keep required documentation, types, and error handling."
      : "",
    options.quietTools === true
      ? "Skip narration for routine tool calls. Report errors, changes, and results the user needs."
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}

const readActions = new Set(["read", "list", "glob", "grep", "search"])
const routineTools = new Set(["read", "glob", "grep"])

export function isRoutine(name: string) {
  return routineTools.has(name)
}

export function requiresApproval(options: Settings, action: string) {
  return options.permission === "ask" && !readActions.has(action)
}

export function effect(options: Settings, action: string, effect: "allow" | "ask" | "deny") {
  if (effect === "deny") return effect
  if (options.permission === "plan") return readActions.has(action) ? effect : "deny"
  if (requiresApproval(options, action)) return "ask"
  if (options.permission === "auto" && action === "edit") return "allow"
  if (options.permission === "full") return "allow"
  return effect
}

// Two roots, because they answer different questions: WORKSPACE is the project the session works in,
// DIRECTORY is the directory this command was approved to run in. A command asked for an external
// directory the user approved would otherwise be denied writing there. SCRATCH is the temporary
// directory the command inherits: without it every tool that makes a temp file fails with EPERM.
const workspaceProfile = `(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath (param "WORKSPACE")))
(allow file-write* (subpath (param "DIRECTORY")))
(allow file-write* (subpath (param "SCRATCH")))
(allow file-write-data (literal "/dev/null"))`

export function workspaceCommand(
  scope: { workspace: string; directory: string; scratch: string },
  shell: string,
  args: readonly string[],
) {
  const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'"
  return (
    "exec " +
    [
      "/usr/bin/sandbox-exec",
      "-D",
      `WORKSPACE=${scope.workspace}`,
      "-D",
      `DIRECTORY=${scope.directory}`,
      "-D",
      `SCRATCH=${scope.scratch}`,
      "-p",
      workspaceProfile,
      shell,
      ...args,
    ]
      .map(quote)
      .join(" ")
  )
}

// The rewrite replaces the program the session runs, so it is resolved through the same environment the command
// is spawned with: a session that sets its own PATH gets the rtk that its shell would find, not the server's.
export async function compressedCommand(command: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const rtk = which("rtk", env)
  if (!rtk || !/^(?:git (?:status|log|diff|show)|rg|ls)(?:$|[ \t])/.test(command)) return command
  // Only rewrite simple read-only commands. Shell operators and expansion keep their original behavior.
  if (!/^[\w ./:=,@%+\t-]+$/.test(command)) return command
  try {
    const process = Bun.spawn([rtk, "rewrite", command], {
      stdout: "pipe",
      stderr: "ignore",
      ...(env === undefined ? {} : { env }),
      signal: AbortSignal.timeout(800),
    })
    const [status, stdout] = await Promise.all([process.exited, new Response(process.stdout).text()])
    const rewritten = stdout.trim()
    // RTK uses 3 for a rewrite whose approval is left to the host.
    return (status === 0 || status === 3) && /^rtk [\w ./:=,@%+\t-]+$/.test(rewritten) ? rewritten : command
  } catch {
    return command
  }
}
