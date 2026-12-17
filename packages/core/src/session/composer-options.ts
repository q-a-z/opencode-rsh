import { SessionComposer } from "@opencode/schema/session-composer"
import { Schema } from "effect"
import { which } from "../util/which.js"

export function read(metadata: unknown): typeof SessionComposer.Type {
  if (!metadata || typeof metadata !== "object" || !("rshComposer" in metadata)) return {}
  return Schema.is(SessionComposer)(metadata.rshComposer) ? metadata.rshComposer : {}
}

const samplingProfiles = {
  precise: { temperature: 0.2, topP: 0.9 },
  balanced: { temperature: 0.7, topP: 0.95 },
  creative: { temperature: 1.15, topP: 1 },
} as const

export function sampling(options: typeof SessionComposer.Type) {
  if (options.samplingProfile) return options.samplingProfile
  if (options.sampling && options.sampling !== "default") return samplingProfiles[options.sampling]
  return {}
}

export function guidance(options: typeof SessionComposer.Type) {
  return [
    options.caveman
      ? "Keep prose telegraphic and concise. Keep facts, code, identifiers, and warnings needed for correctness."
      : "",
    options.leanCode
      ? "When generating code, avoid boilerplate and comments that repeat the code. Keep required documentation, types, and error handling."
      : "",
    options.quietTools
      ? "Skip narration for routine tool calls. Report errors, changes, and results the user needs."
      : "",
  ].filter(Boolean).join("\n")
}

const routineTools = new Set(["read", "glob", "grep"])

export function isRoutine(name: string) {
  return routineTools.has(name)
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
