import { expect, test } from "bun:test"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"

test("renders the default system prompt instructions", () => {
  const prompt = SessionSystemPrompt.make(["edit", "read", "shell"])
  expect(prompt).not.toContain("${OPENCODE_TOOL_GUIDANCE}")
  expect(prompt).toContain("Use the edit tool for targeted changes to existing text files")
})

test("registers the shared interactive policy without replacing the harness prompt", () => {
  expect(SessionSystemPrompt.registry.find((entry) => entry.id === "policy")?.default).toBe(SessionSystemPrompt.policy)
  expect(SessionSystemPrompt.make(["shell"])).toContain("<background-result>")
  expect(SessionSystemPrompt.policy).toContain("Ask the user through the question tool when it is available")
})
