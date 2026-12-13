import { expect, test } from "bun:test"
import { pages, verifiedEvidence, type Source } from "@opencode/core/session/audit/evidence"

const source: Source = {
  id: "1",
  messageID: "message",
  callID: "call",
  kind: "tool-result",
  label: "Tool result · shell",
  text: "TensorFold invoked the module.",
}

test("audit citations come from saved evidence and keep the exact tool locator", () => {
  const sources = new Map([[source.id, source]])
  expect(verifiedEvidence(sources, [
    { id: "1", quote: "TensorFold invoked the module" },
    { id: "1", quote: "Our engine invoked the module" },
    { id: "2", quote: "TensorFold invoked the module" },
  ])).toEqual([{
    id: "1", messageID: "message", callID: "call", kind: "tool-result",
    label: "Tool result · shell", quote: "TensorFold invoked the module",
  }])
})

test("audit batch boundaries preserve all original Unicode text and identifiers", () => {
  const text = "a😀\n\t\"\\б".repeat(200)
  const long = { ...source, text }
  const batches = pages([long, { ...source, id: "2" }], 350)
  expect(batches.length).toBeGreaterThan(1)
  expect(batches.every((batch) => Buffer.byteLength(JSON.stringify(batch)) <= 350)).toBe(true)
  expect(batches.flat().filter((entry) => entry.id === "1").map((entry) => entry.text).join("")).toBe(text)
  expect(batches.at(-1)?.at(-1)?.id).toBe("2")
})
