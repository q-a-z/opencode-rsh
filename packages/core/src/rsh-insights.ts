import { randomUUID } from "node:crypto"
import { appendFile, mkdir, open, rename, rm, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { Flock } from "@opencode/util/flock"
import { Global } from "@opencode/util/global"
import type { LLMRequest } from "@opencode/ai/effect"
import { TrajectoryEntry, type ContextEstimate } from "@opencode/schema/rsh-insights"
import type { TokenUsage } from "@opencode/schema/token-usage"
import { Clock, Effect, Exit, Schema } from "effect"
import { Config } from "./config.js"
import { Token } from "./util/token.js"

// A live session writes one row per step, title, generate and compaction, so a file has to bound
// itself: past 2 MiB it is pruned back to the megabyte the reader actually looks at. Nothing ages out
// - a session's trajectory lives until that session is deleted, which is what discardTrajectory and
// Session.remove are for.
const MAX_FILE_BYTES = 2 * 1024 * 1024
const KEEP_BYTES = 1_048_576

// Resolved per call, the way util/global.ts:79 resolves OPENCODE_CONFIG_DIR, so the store can be
// relocated - and tested - without a restart.
function trajectoryDir() {
  return path.join(process.env.OPENCODE_RSH_INSIGHTS_DIR ?? path.join(Global.Path.data, "rsh-insights"), "trajectory")
}

export async function ensureTrajectoryDirectory() {
  const directory = trajectoryDir()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  return directory
}

const decodeRow = Schema.decodeUnknownSync(TrajectoryEntry)

function trajectoryFile(sessionID: string) {
  if (!/^ses_[a-zA-Z0-9]+$/.test(sessionID)) throw new Error("Invalid session ID")
  return path.join(trajectoryDir(), `${sessionID}.jsonl`)
}

/** Keeps one file within KEEP_BYTES of its newest content, cutting at the next whole line. */
async function prune(file: string) {
  const handle = await open(file, "r").catch(() => undefined)
  if (!handle) return
  try {
    const { size } = await handle.stat()
    if (size <= MAX_FILE_BYTES) return
    const buffer = Buffer.alloc(KEEP_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - KEEP_BYTES)
    const tail = buffer.subarray(0, bytesRead)
    const newline = tail.indexOf(0x0a) + 1
    const kept = tail.subarray(newline > 0 ? newline : 0)
    const temp = `${file}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, kept, { mode: 0o600, flag: "wx" })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
  } finally {
    await handle.close()
  }
}

async function recordTrajectory(sessionID: string, entry: Omit<TrajectoryEntry, "id">) {
  const dir = trajectoryDir()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = trajectoryFile(sessionID)
  await using _ = await Flock.acquire(sessionID, { dir: path.join(dir, ".locks") })
  await appendFile(file, JSON.stringify({ id: randomUUID(), ...entry }) + "\n", { mode: 0o600 })
  await prune(file)
}

const sources = new WeakMap<LLMRequest, { policy: number; memory: number; checkpoint?: string }>()

export function markContextSources(request: LLMRequest, policy: number, recallText?: string, checkpoint?: string) {
  const memory = recallText === undefined ? -1 : request.messages.findLastIndex((message) =>
    message.role === "user" && message.id === undefined && message.content.length === 1 &&
    message.content[0]?.type === "text" && message.content[0].text === recallText)
  sources.set(request, { policy, memory, checkpoint })
}

function estimate(request: LLMRequest): ContextEstimate {
  const totals = new Map<ContextEstimate["largest"][number]["kind"], number>()
  const largest: ContextEstimate["largest"][number][] = []
  const callMessages = new Map<string, string>()
  let media = 0

  const add = (kind: ContextEstimate["largest"][number]["kind"], label: string, value: string, id: string | null) => {
    const tokens = value ? Token.estimate(value) : 0
    if (!tokens) return
    totals.set(kind, (totals.get(kind) ?? 0) + tokens)
    if (largest.length >= 12 && tokens <= largest[largest.length - 1]!.tokens) return
    largest.push({ id, kind, label, tokens })
    largest.sort((a, b) => b.tokens - a.tokens)
    if (largest.length > 12) largest.pop()
  }

  const source = sources.get(request)
  for (const [index, part] of (request.system ?? []).entries()) {
    const experimental = part.metadata?.experimental
    const instructions = typeof experimental === "object" && experimental !== null && "instructions" in experimental
    const kind = index === source?.policy ? "policy" : instructions ? "instructions" : "system"
    add(kind, kind, part.text, null)
  }
  for (const [index, message] of request.messages.entries()) {
    for (const part of message.content) {
      if (part.type === "media") media++
      if (part.type === "text") {
        const kind = index === source?.memory ? "memory"
          : source?.checkpoint !== undefined && message.id === source.checkpoint ? "checkpoint"
          : message.role === "system" ? "system" : "messages"
        add(kind, kind === "memory" ? "memory recall" : message.role, part.text, message.id ?? null)
      }
      if (part.type === "compaction") add("checkpoint", "compaction", JSON.stringify(part), message.id ?? null)
      if (part.type === "reasoning") add("messages", "reasoning", part.text, message.id ?? null)
      if (part.type === "tool-call") {
        if (message.id) callMessages.set(part.id, message.id)
        add("tool history", part.name, JSON.stringify(part.input) ?? "", message.id ?? null)
      }
      if (part.type === "tool-result") {
        const result = part.result
        const output = result.type === "content"
          ? result.value.map((item) => {
              if (item.type !== "text") media++
              return item.type === "text" ? item.text : ""
            }).join("\n")
          : typeof result.value === "string" ? result.value : JSON.stringify(result.value) ?? ""
        add("tool history", part.name, output, message.id ?? callMessages.get(part.id) ?? null)
      }
    }
    for (const tool of ("tools" in message ? message.tools?.add ?? [] : [])) {
      add("tool definitions", tool.name, JSON.stringify(tool), null)
    }
  }
  for (const tool of request.tools) add("tool definitions", tool.name, JSON.stringify(tool), null)
  return { categories: [...totals].map(([kind, tokens]) => ({ id: null, kind, label: kind, tokens })), largest, media }
}

export const trajectoryRecording = (config: Config.Interface) =>
  config.entries().pipe(Effect.map((entries) => Config.latest(entries, "trajectory_recording") !== false))

export function trackTrajectory<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  info: {
    sessionID: string
    messageID?: string
    kind: NonNullable<TrajectoryEntry["kind"]>
    model: { providerID: string; id: string }
    request: LLMRequest
    tokens: (exit: Exit.Exit<A, E>) => TokenUsage.Info | undefined
    failed?: () => boolean
  },
  recording = Effect.succeed(true),
) {
  return Effect.gen(function* () {
    const time = yield* Clock.currentTimeMillis
    return yield* effect.pipe(Effect.onExit((exit) => Effect.gen(function* () {
      if (!(yield* recording)) return
      const end = yield* Clock.currentTimeMillis
      yield* Effect.tryPromise(() => recordTrajectory(info.sessionID, {
        messageID: info.messageID ?? "",
        kind: info.kind,
        time,
        durationMs: Math.max(0, end - time),
        providerID: info.model.providerID,
        modelID: info.model.id,
        status: Exit.hasInterrupts(exit) ? "interrupted" : Exit.isFailure(exit) || info.failed?.() ? "failed" : "completed",
        messages: info.request.messages.slice(-256).map((message) => message.role),
        tools: info.request.tools.slice(0, 256).map((tool) => tool.name),
        ...(info.kind === "step" || info.kind === "compaction" ? { context: estimate(info.request) } : {}),
        tokens: info.tokens(exit) ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      })).pipe(Effect.catch(() => Effect.logDebug("Could not write RSH trajectory")))
    })))
  })
}

/** Removes a deleted session's trajectory. Called from `Session.remove`; idempotent. */
export async function discardTrajectory(sessionID: string) {
  await unlink(trajectoryFile(sessionID)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
}

export async function readTrajectory(sessionID: string, allRetained = false) {
  const file = await open(trajectoryFile(sessionID), "r").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
  if (!file) return []
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - (allRetained ? MAX_FILE_BYTES : KEEP_BYTES))
    const buffer = Buffer.alloc(size - start)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
    const lines = buffer.subarray(0, bytesRead).toString("utf8").split("\n").slice(start === 0 ? 0 : 1)
    const rows = lines.filter(Boolean)
    return (allRetained ? rows : rows.slice(-200)).reverse().flatMap((line) => {
      try { return [decodeRow(JSON.parse(line))] } catch { return [] }
    })
  } finally {
    await file.close()
  }
}
