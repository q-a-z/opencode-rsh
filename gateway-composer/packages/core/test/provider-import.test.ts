import { describe, expect, test } from "bun:test"
import { mode } from "../src/provider-import"

describe("provider import API mode", () => {
  test("preserves OpenAI Responses package", () => {
    expect(mode("@opencode/ai/providers/openai-compatible-responses")).toBe(
      "@opencode/ai/providers/openai-compatible-responses",
    )
  })

  test("preserves Chat Completions package", () => {
    expect(mode("@opencode/ai/providers/openai-compatible")).toBe("@opencode/ai/providers/openai-compatible")
  })
})
