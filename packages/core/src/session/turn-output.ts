import { Message, type ToolResultPart } from "@opencode/ai/effect"
import { Token } from "../util/token.js"

export const MAX_TURN_TOKENS = 2_048
export const MAX_TOOL_TOKENS = 1_024
const notice = "[Output outside the turn budget (estimated tokens). Use search_logs to retrieve matching lines.]"
const segmenter = new Intl.Segmenter("en", { granularity: "word" })

// ICU segments words and punctuation locally. The shared length estimate also accounts for words that span
// several model tokens. Neither estimate depends on the active provider's exact tokenizer.
function estimate(text: string, limit: number): number {
  const byLength = Token.estimate(text)
  if (text.length === 0) return 0
  if (byLength > limit) return byLength
  let segments = 0
  for (const { segment } of segmenter.segment(text)) {
    if (segment.trim() !== "" && ++segments > limit) return segments
  }
  return Math.max(1, byLength, segments)
}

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
  if (estimate(notice, budget) > budget) return ""
  let low = 0
  let high = value.length
  while (low < high) {
    const length = Math.ceil((low + high) / 2)
    if (estimate(`${notice}\n${value.slice(-length)}`, budget) <= budget) low = length
    else high = length - 1
  }
  if (low === 0) return notice
  let start = value.length - low
  const first = value.charCodeAt(start)
  if (first >= 0xdc00 && first <= 0xdfff && start > 0) {
    const previous = value.charCodeAt(start - 1)
    if (previous >= 0xd800 && previous <= 0xdbff) start++
  }
  return start === value.length ? notice : `${notice}\n${value.slice(start)}`
}

export function bound(
  messages: readonly Message[],
  start: number,
  budget = MAX_TURN_TOKENS,
  perTool = MAX_TOOL_TOKENS,
): readonly Message[] {
  const candidates = messages.slice(start).flatMap((message) =>
    message.role === "tool" ? message.content.filter((part) => part.name !== "question") : [],
  )
  const entries = candidates.reverse().map((part) => {
    const text = payload(part)
    return { part, text, tokens: estimate(text, budget) }
  })
  const totals = new Map<string, number>()
  let turnTokens = 0
  for (const { part, tokens } of entries) {
    turnTokens += tokens
    totals.set(part.name, (totals.get(part.name) ?? 0) + tokens)
  }
  if (turnTokens <= budget && [...totals.values()].every((tokens) => tokens <= perTool)) return messages

  const replacements = new Map<ToolResultPart, ToolResultPart>()
  const allocated = new Map<string, number>()
  // Give failed tools a share of the budget and reserve the rest for the latest results.
  const failed = entries.filter(({ part }) => part.result.type === "error")
  const failureBudget = Math.min(Math.floor(budget / 4), failed.reduce((sum, { tokens }) => sum + tokens, 0))
  const allocate = (list: typeof entries, room: number) => {
    for (const { part, text, tokens } of list) {
      const used = allocated.get(part.name) ?? 0
      const available = Math.min(room, perTool - used)
      const shown = tokens <= available ? text : preview(text, available)
      const kept = estimate(shown, available)
      room -= kept
      allocated.set(part.name, used + kept)
      if (tokens <= available) continue
      const result = part.result
      replacements.set(part, {
        ...part,
        result: result.type === "content"
          ? { type: "content", value: [{ type: "text", text: shown }, ...result.value.filter((item) => item.type !== "text")] }
          : { type: result.type === "error" ? "error" : "text", value: shown },
      })
    }
    return room
  }
  const failedRoom = allocate(failed, failureBudget)
  allocate(entries.filter(({ part }) => part.result.type !== "error"), budget - failureBudget + failedRoom)
  return messages.map((message, index) => {
    if (index < start || message.role !== "tool") return message
    const content = message.content.map((part) => replacements.get(part) ?? part)
    return content.some((part, i) => part !== message.content[i]) ? Message.make({ ...message, content }) : message
  })
}
