import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { existsSync, mkdirSync } from "node:fs"
import { createInterface } from "node:readline"
import path from "node:path"
import { createHash } from "node:crypto"
import { Effect, Schema } from "effect"
import { Global } from "@opencode/util/global"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import {
  MemoryGraph,
  MemoryRecalled,
  MemorySessionPolicy,
  MemorySettings,
  MemoryStatus,
  type MemoryAction,
} from "@opencode/schema/rsh-insights"
import { Credential } from "./credential.js"
import { Integration } from "./integration.js"
import { Provider as Providers } from "./provider.js"

const onnxKey = "onnx:paraphrase-multilingual-MiniLM-L12-v2:int8-1:384"
/**
 * The settings a store with nothing configured yet runs on: the Graph Memories worker answers
 * `settings` with `null` until something is written, so `memorySettings` falls back to these and they
 * are the shipped behaviour. They are the values the fork is used with, not the conservative ones an
 * early spike shipped with: extraction off on a fresh install meant the graph stayed empty and the
 * panel looked broken, which is what the feature is for. Cost of `extraction.mode: "session"` is one
 * extra model call per `extractionEveryTurns` turns, on the session's own model, and only where the
 * worker binary is installed (`memoryEnabled`).
 */
export const memoryDefaults: MemorySettings = {
  embedding: { mode: "onnx" },
  extraction: { mode: "session" },
  extractionEveryTurns: 1,
  extractionTimeoutSeconds: 120,
  extractionInputChars: 12000,
  graphDepth: 3,
  recall: true,
  recallLimit: 10,
  recallTokens: 2000,
}
const root = path.join(Global.Path.data, "rsh-insights")
const workerPath = () =>
  process.env.OPENCODE_RSH_MEMORY_BINARY ?? path.join(path.dirname(process.execPath), "opencode-rsh-memory")
const modelPath = () =>
  process.env.OPENCODE_RSH_MEMORY_MODEL ??
  path.join(path.dirname(workerPath()), "assets", "models", "multilingual-minilm-l12-v2")

let child: ChildProcessWithoutNullStreams | undefined
let sequence = 0
const waiting = new Map<number, (error?: Error, data?: unknown) => void>()

function worker() {
  if (child) return child
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("Graph Memories requires Apple Silicon.")
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const proc = spawn(workerPath(), [root, modelPath()], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: process.env.PATH, LANG: process.env.LANG },
  })
  child = proc
  const stop = () => {
    if (proc !== child) return
    child = undefined
    proc.kill()
    const error = new Error("The Graph Memories process stopped or could not start.")
    for (const complete of waiting.values()) complete(error)
  }
  proc.stderr.resume()
  proc.once("error", stop)
  proc.stdin.on("error", stop)
  proc.once("exit", stop)
  createInterface({ input: proc.stdout }).on("line", (line) => {
    if (proc !== child) return
    try {
      const result = JSON.parse(line) as { id: number; result?: unknown; error?: string }
      waiting.get(result.id)?.(result.error ? new Error(result.error) : undefined, result.result)
    } catch {
      stop()
    }
  })
  return proc
}

export function memoryCall(op: string, body?: unknown, scope = "global", timeout = 5000) {
  return new Promise<unknown>((resolve, reject) => {
    const proc = worker()
    const id = ++sequence
    const complete = (error?: Error, data?: unknown) => {
      clearTimeout(timer)
      waiting.delete(id)
      if (error) reject(error)
      else resolve(data)
    }
    const timer = setTimeout(() => {
      proc.kill()
      complete(new Error("Graph Memories request timed out."))
    }, timeout)
    waiting.set(id, complete)
    proc.stdin.write(JSON.stringify({ id, op, scope, body }) + "\n")
  })
}

const graph = Schema.decodeUnknownSync(MemoryGraph)
const config = Schema.decodeUnknownSync(MemorySettings)
const recalled = Schema.decodeUnknownSync(MemoryRecalled)
const policy = Schema.decodeUnknownSync(MemorySessionPolicy)
const status = Schema.decodeUnknownSync(MemoryStatus)
let indexError: string | undefined
export const readMemory = async (scope: string) => graph(await memoryCall("graph", undefined, scope))
export const updateMemory = async (action: MemoryAction, scope: string) =>
  graph(await memoryCall("action", action, scope))
export const memorySettings = async () => config({ ...memoryDefaults, ...((await memoryCall("settings")) as Partial<MemorySettings> | null) })
export const saveMemorySettings = async (settings: MemorySettings) => config(await memoryCall("configure", settings))
export const readMemoryStatus = async () => ({
  ...status(await memoryCall("status")),
  ...(indexError ? { indexError } : {}),
})
export const readSessionPolicy = async (id: string) => policy(await memoryCall("policy", { id }))
export const readRecalled = async (id: string, scope: string) => recalled(await memoryCall("recalled", { id }, scope))
export const saveSessionPolicy = async (id: string, settings: MemorySessionPolicy) =>
  policy(await memoryCall("savePolicy", { id, ...settings }))
/**
 * The one short sentence a memory failure gets, for `MemoryStatus.lastError` and `indexError`: the
 * Graph Memories panel shows that text verbatim, and it is the only place a user learns why the graph
 * stayed empty. Effect already words the failures worth distinguishing - a refused request, a request
 * that ran out of time - so this flattens rather than interprets. `undefined` when there is nothing to
 * say.
 */
export function memoryFailure(error: unknown) {
  const text =
    error instanceof Error
      ? error.message.trim() || error.name
      : typeof error === "string"
        ? error.trim()
        : typeof error === "object" && error !== null
          ? String((error as { cause?: unknown }).cause ?? "").trim()
          : ""
  const flat = text.replace(/\s+/g, " ")
  return flat ? flat.slice(0, 160) : undefined
}
export const memoryEnabled = () => process.platform === "darwin" && process.arch === "arm64" && existsSync(workerPath())

export const memoryIO = <T>(run: () => Promise<T>) => Effect.tryPromise(run)

export const embedder = Effect.fnUntraced(function* (settings: MemorySettings) {
  const selection = JSON.stringify(settings.embedding)
  if (settings.embedding.mode === "onnx") return { key: onnxKey, selection, encode: undefined }
  const ref = settings.embedding.model
  const providers = yield* Providers.Service
  const provider = yield* providers.get(Provider.ID.make(ref.providerID))
  const providerSettings = provider?.settings
  if (typeof providerSettings?.baseURL !== "string") {
    return yield* Effect.fail(new Error("The embedding provider has no OpenAI-compatible base URL."))
  }
  const base = providerSettings.baseURL.replace(/\/+$/, "")
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service
  const integration = yield* integrations.get(Integration.ID.make(provider?.integrationID ?? ref.providerID))
  const connection = integration?.connections.find((item) => item.type === "credential")
  const stored = connection ? yield* credentials.get(Credential.ID.make(connection.id)) : undefined
  const apiKey = typeof providerSettings.apiKey === "string" ? providerSettings.apiKey
    : stored?.value.type === "key" ? stored.value.key
    : stored?.value.type === "oauth" ? stored.value.access
    : undefined
  const identity = createHash("sha256")
    .update(JSON.stringify([ref.providerID, base, ref.modelID]))
    .digest("hex")
  const encode = async (text: string, signal?: AbortSignal) => {
    const response = await fetch(base + "/embeddings", {
      method: "POST",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model: ref.modelID, input: text }),
    })
    if (!response.ok) throw new Error(`Embedding provider returned HTTP ${response.status}.`)
    const body = (await response.json()) as { data?: { embedding?: number[] }[] }
    const vector = body.data?.[0]?.embedding
    if (
      !Array.isArray(vector) ||
      vector.length === 0 ||
      vector.length > 8192 ||
      vector.some((value) => typeof value !== "number" || !Number.isFinite(value))
    )
      throw new Error("Invalid embedding vector.")
    return vector
  }
  // The probe establishes dimensions before selecting an index. A change creates a new generation.
  const dimensions = (yield* Effect.tryPromise((signal) => encode("rsh2 embedding dimension check", signal))).length
  return {
    key: `external:${identity}:${dimensions}`,
    selection,
    encode: async (text: string, signal?: AbortSignal) => {
      const vector = await encode(text, signal)
      if (vector.length !== dimensions) throw new Error("Embedding dimensions changed. Retry to reindex.")
      return vector
    },
  }
})

export const modelRef = (ref: { readonly providerID: string; readonly modelID: string }) =>
  Model.Ref.make({ id: Model.ID.make(ref.modelID), providerID: Provider.ID.make(ref.providerID) })

let indexing: Promise<void> | undefined
export function indexMemories(embedding: {
  key: string
  selection: string
  encode?: (text: string) => Promise<number[]>
}): Promise<void> {
  if (indexing)
    return indexing.then(async () => {
      if (JSON.stringify((await memorySettings()).embedding) === embedding.selection) await indexMemories(embedding)
    })
  indexing = (async () => {
    while (true) {
      const pending = (await memoryCall("stale", { key: embedding.key })) as {
        id: string
        text: string
        revision: number
      }[]
      if (!pending.length) break
      for (const row of pending) {
        if (JSON.stringify((await memorySettings()).embedding) !== embedding.selection) return
        const vector = await embedding.encode?.(row.text)
        if (JSON.stringify((await memorySettings()).embedding) !== embedding.selection) return
        await memoryCall("index", { ...row, key: embedding.key, vector })
      }
    }
    indexError = undefined
  })()
    .catch((error: unknown) => {
      indexError = `Embedding or indexing failed: ${memoryFailure(error) ?? "the memory process reported no reason"}. Check the selected model and retry.`
    })
    .finally(() => {
      indexing = undefined
    })
  return indexing
}

export const searchMemory = Effect.fnUntraced(function* (text: string, scope: string, settings: MemorySettings) {
  const lexical = memoryIO(() => memoryCall("search", { text, depth: settings.graphDepth }, scope))
  const result = yield* Effect.gen(function* () {
    const embedding = yield* embedder(settings)
    const vector = embedding.encode ? yield* Effect.tryPromise((signal) => embedding.encode!(text, signal)) : undefined
    return yield* memoryIO(() => memoryCall("search", { text, key: embedding.key, vector, depth: settings.graphDepth }, scope))
  }).pipe(Effect.catch(() => lexical))
  return graph(result)
})
