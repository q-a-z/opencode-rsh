import { describe, expect, test } from "bun:test"
import { MemorySettings } from "@opencode/schema/rsh-insights"
import { Schema } from "effect"
import { memoryDefaults, memorySettings } from "@opencode/core/rsh-memory"
import { memoryWorker } from "./fixture/memory-worker"

// Graph Memories only runs its worker on Apple Silicon; off that platform `worker()` refuses before it
// spawns, so there is nothing for this file to drive.
const supported = process.platform === "darwin" && process.arch === "arm64"

// A worker stub with no answers written is a store nothing has configured yet, which answers `null`.
const stored = (settings: unknown) => memoryWorker.reply({ settings })
const clear = () => memoryWorker.clear()

describe("graph memory default settings", () => {
  test.skipIf(!supported)("a store with nothing configured extracts and recalls", async () => {
    clear()

    const settings = await memorySettings()

    expect(settings.extraction.mode).toBe("session")
    expect(settings.recall).toBe(true)
    expect(settings.graphDepth).toBe(3)
    expect(settings.recallLimit).toBe(10)
    expect(settings.recallTokens).toBe(2000)
    clear()
  })

  test.skipIf(!supported)("what a session configured still wins", async () => {
    stored({ extraction: { mode: "off" }, recall: false })

    const settings = await memorySettings()

    expect(settings.extraction).toEqual({ mode: "off" })
    expect(settings.recall).toBe(false)
    // Keys the store left out keep their shipped values rather than disappearing.
    expect(settings.recallLimit).toBe(10)
    expect(settings.embedding).toEqual({ mode: "onnx" })
    clear()
  })

  test("the shipped defaults pass the validation a submitted config is held to", () => {
    // `memorySettings` decodes the merged form with the same schema, so a default out of range would
    // throw on every read of the Graph Memories panel.
    expect(() => Schema.decodeUnknownSync(MemorySettings)(memoryDefaults)).not.toThrow()
    expect(Schema.encodeSync(MemorySettings)(memoryDefaults)).toEqual(memoryDefaults)
  })
})
