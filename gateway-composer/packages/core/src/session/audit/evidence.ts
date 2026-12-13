import { shellArchive, toolArchive } from "./archived.js"
import type { Evidence, EvidenceKind } from "@opencode/schema/session-audit"
import type { SessionMessage } from "../message.js"

export type Source = Omit<typeof Evidence.Type, "quote"> & { readonly text: string }
type Kind = typeof EvidenceKind.Type

export async function collect(
  messages: ReadonlyArray<SessionMessage.MediaInfo>,
  scope: { data: string; projectID: string; sessionID: string },
) {
  const sources: Source[] = []
  const limitations = new Set<string>()
  const append = (messageID: string, kind: Kind, label: string, text: string, callID?: string) => {
    if (!text.trim()) return
    sources.push({ id: String(sources.length + 1), kind, label, text, messageID, ...(callID ? { callID } : {}) })
  }
  for (const message of messages) {
    switch (message.type) {
      case "user":
        if (message.metadata?.source === "goal") append(message.id, "system", "Goal kickoff", message.text)
        else append(message.id, "user", "User message", message.text)
        if (message.files?.length) limitations.add("Attachments were identified in the transcript. Their contents were not inspected.")
        break
      case "assistant":
        if (!message.time.completed) limitations.add("An assistant step was still in progress when the audit started.")
        for (const part of message.content) {
          if (part.type === "text") append(message.id, "assistant", "Assistant message", part.text)
          if (part.type !== "tool") continue
          append(message.id, "tool-call", `Tool call · ${part.name}`,
            JSON.stringify({ status: part.state.status, executed: part.executed, input: part.state.input }), part.id)
          if (part.state.status === "completed" || part.state.status === "error") {
            const lines = (part.state.content ?? []).flatMap((item) => item.type === "text" ? [item.text] : [])
            if (part.state.status === "error") lines.unshift(JSON.stringify(part.state.error))
            append(message.id, "tool-result", `Tool result · ${part.name}`, lines.join("\n"), part.id)
            const metadata = part.state.metadata
            const shell = metadata?.logSessionID === scope.sessionID
              ? await shellArchive(scope.data, scope.projectID, metadata?.logShellID)
              : undefined
            const archived = shell ?? await toolArchive(scope.data, metadata?.outputPath)
            if (archived?.text) append(message.id, "tool-result", `Archived result · ${part.name}`, archived.text, part.id)
            if (archived?.limited) limitations.add("An archived tool result exceeded the 2 MiB per-log review limit.")
            if (!archived && (metadata?.truncated || metadata?.logShellID))
              limitations.add("At least one archived tool result was unavailable. The report used the excerpt stored in the transcript.")
            if (part.state.content?.some((item) => item.type !== "text")) limitations.add("Non-text tool results were not inspected.")
          }
        }
        if (message.error) append(message.id, "assistant", "Assistant step error", JSON.stringify(message.error))
        if (message.snapshot?.files?.length) append(message.id, "tool-result", "Recorded changed files", JSON.stringify(message.snapshot.files))
        break
      case "compaction":
        if (message.status === "completed") {
          append(message.id, "compaction", "Context summary", message.summary)
          if (!message.summary) limitations.add("An opaque provider checkpoint could not be inspected. Original transcript entries were read where available.")
        }
        break
      case "system":
      case "synthetic":
        append(message.id, "system", "Harness event", message.text)
        break
      case "shell":
        append(message.id, "shell", "Terminal operation", JSON.stringify({ command: message.command, status: message.status, exit: message.exit, output: message.output }))
        const log = await shellArchive(scope.data, scope.projectID, message.shellID)
        if (log?.text) append(message.id, "shell", "Archived terminal output", log.text)
        if (log?.limited) limitations.add("Archived terminal output exceeded the 2 MiB per-log review limit.")
        break
    }
  }
  return { sources, limitations }
}

type Reference = { readonly id: string; readonly quote: string }
export function verifiedEvidence(sourceMap: ReadonlyMap<string, Source>, references: readonly Reference[]) {
  return references.flatMap((reference): Array<typeof Evidence.Type> => {
    const source = sourceMap.get(reference.id)
    const quote = reference.quote.trim()
    if (!source || quote.length < 3 || !source.text.includes(quote)) return []
    const { text: _, ...locator } = source
    return [{ ...locator, quote }]
  })
}

/** Split on Unicode boundaries. JSON byte size includes escaping and never truncates the text. */
export function pages(sources: ReadonlyArray<Source>, budget: number): Source[][] {
  const result: Source[][] = []
  let current: Source[] = []
  let size = 2
  for (const source of sources) {
    const add = (record: Source) => {
      const bytes = Buffer.byteLength(JSON.stringify(record)) + 1
      if (size + bytes > budget && current.length) {
        result.push(current)
        current = []
        size = 2
      }
      current.push(record)
      size += bytes
    }
    const bytes = Buffer.byteLength(JSON.stringify(source)) + 3
    if (bytes <= budget) {
      add(source)
      continue
    }
    // A JSON character occupies at most six bytes including escapes. Reserve room for the locator.
    const max = Math.max(1, Math.floor((budget - Buffer.byteLength(JSON.stringify({ ...source, text: "" })) - 3) / 6))
    const chars = Array.from(source.text)
    for (let offset = 0; offset < chars.length; offset += max) add({ ...source, text: chars.slice(offset, offset + max).join("") })
  }
  if (current.length) result.push(current)
  return result
}
