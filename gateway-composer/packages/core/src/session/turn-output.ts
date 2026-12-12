import { Message, type ToolResultPart } from "@opencode/ai/effect"

export const MAX_BYTES = 8 * 1024
const notice = "[Output outside the turn budget. Use search_logs to retrieve matching lines.]"

function payload(part: ToolResultPart): string {
  switch (part.result.type) {
    case "text":
      return String(part.result.value ?? "")
    case "content":
      return part.result.value.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n")
    default:
      return JSON.stringify(part.result.value) ?? ""
  }
}

function preview(value: string, budget: number): string {
  const bytes = Buffer.from(value)
  let start = Math.max(0, bytes.length - budget)
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++
  return bytes.toString("utf8", start)
}

export function bound(messages: readonly Message[], start: number, budget = MAX_BYTES): readonly Message[] {
  const candidates = messages.slice(start).flatMap((message) =>
    message.role === "tool" ? message.content.filter((part) => part.name !== "question") : [],
  )
  const entries = candidates.reverse().map((part) => ({ part, text: payload(part) }))
  const bytes = (value: string) => Buffer.byteLength(value)
  if (entries.reduce((sum, { text }) => sum + bytes(text), 0) <= budget) return messages

  const replacements = new Map<ToolResultPart, ToolResultPart>()
  // Give failed tools a share of the budget and reserve the rest for the latest results.
  const failed = entries.filter(({ part }) => part.result.type === "error")
  const failureBudget = Math.min(Math.floor(budget / 4), failed.reduce((sum, { text }) => sum + bytes(text), 0))
  const allocate = (list: typeof entries, room: number) => {
    for (const { part, text } of list) {
      const length = bytes(text)
      const kept = Math.min(room, length)
      room -= kept
      if (kept === length) continue
      const shown = kept > 0 ? `${notice}\n${preview(text, kept)}` : notice
      const result = part.result
      replacements.set(part, {
        ...part,
        result: result.type === "content"
          ? { type: "content", value: [{ type: "text", text: shown }, ...result.value.filter((item) => item.type !== "text")] }
          : { type: result.type === "error" ? "error" : "text", value: shown },
      })
    }
  }
  allocate(failed, failureBudget)
  allocate(entries.filter(({ part }) => part.result.type !== "error"), budget - failureBudget)
  return messages.map((message, index) => {
    if (index < start || message.role !== "tool") return message
    const content = message.content.map((part) => replacements.get(part) ?? part)
    return content.some((part, i) => part !== message.content[i]) ? Message.make({ ...message, content }) : message
  })
}
