import { expect, test } from "bun:test"
import { providerIDFromName, reservedProviderIDs } from "./custom-provider-id"

test("reserves every catalog id, not just the rows on screen", () => {
  // The dialog used to be handed the connected rows plus the ten popular ids, so a custom provider
  // named after any other real provider took that id verbatim.
  const visible = reservedProviderIDs(
    ["opencode", "opencode-go"],
    [
      "opencode",
      "opencode-go",
      "openai",
      "anthropic",
      "claude-agent",
      "github-copilot",
      "google",
      "openrouter",
      "vercel",
      "google-ai-plan",
    ],
  )

  expect(providerIDFromName("Groq", visible)).toBe("groq")

  const catalog = ["groq", "mistral", "deepseek", "azure", "xai", "cerebras", "amazon-bedrock", "gitlab"]
  const taken = reservedProviderIDs(catalog, ["groq"], ["opencode"])

  expect(providerIDFromName("Groq", taken)).toBe("groq-2")
  expect(providerIDFromName("Mistral", taken)).toBe("mistral-2")
  expect(providerIDFromName("Local Llama", taken)).toBe("local-llama")
})

test("collision suffixes skip ids already taken", () => {
  const taken = reservedProviderIDs(["custom", "custom-2", "custom-3"])
  expect(providerIDFromName("custom", taken)).toBe("custom-4")
  // A name with no word characters falls back to the same base, so it takes the same next free id.
  expect(providerIDFromName("?!?", taken)).toBe("custom-4")
  expect(providerIDFromName("?!?", reservedProviderIDs(["other"]))).toBe("custom")
})
