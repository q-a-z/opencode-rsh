import { afterAll, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import type { LLMRequest } from "@opencode/ai/effect"
import { discardTrajectory, markContextSources, readTrajectory, trackTrajectory } from "@opencode/core/rsh-insights"

const request = { messages: [], tools: [] } as unknown as LLMRequest
const made: string[] = []

/** A fresh store root, because the module caches the directory it has already created. */
async function store(name: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `rsh-insights-${name}-`))
  made.push(root)
  process.env.OPENCODE_RSH_INSIGHTS_DIR = root
  const dir = path.join(root, "trajectory")
  await fs.mkdir(dir, { recursive: true })
  return dir
}

const record = (sessionID: string) =>
  trackTrajectory(Effect.succeed(null), {
    sessionID,
    kind: "generate",
    model: { providerID: "opencode", id: "test" },
    request,
    tokens: () => undefined,
  }).pipe(Effect.runPromise)

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  )

afterAll(async () => {
  delete process.env.OPENCODE_RSH_INSIGHTS_DIR
  await Promise.all(made.map((root) => fs.rm(root, { recursive: true, force: true })))
})

test("bounds one session's trajectory at the size the reader can see", async () => {
  const dir = await store("prune")
  const file = path.join(dir, "ses_prune.jsonl")

  await record("ses_prune")
  const line = (await fs.readFile(file, "utf8")).trim() + "\n"
  await fs.writeFile(file, line.repeat(Math.ceil((2.5 * 1024 * 1024) / line.length)))
  await record("ses_prune")

  expect((await fs.stat(file)).size).toBeLessThan(1024 * 1024 + line.length + 1024)
  expect((await readTrajectory("ses_prune")).length).toBe(200)
})

test("records model context by source without persisting its text", async () => {
  const dir = await store("sources")
  const recalled = "A distinctive recalled fact"
  const step = {
    ...request,
    system: [
      { type: "text", text: "Harness instructions" },
      { type: "text", text: "Project instructions", metadata: { experimental: { instructions: [] } } },
      { type: "text", text: "Policy instructions" },
    ],
    messages: [
      { id: "summary", role: "user", content: [{ type: "text", text: "An earlier checkpoint" }] },
      { role: "user", content: [{ type: "text", text: recalled }] },
      { id: "prompt", role: "user", content: [{ type: "text", text: recalled }] },
    ],
  } satisfies LLMRequest
  markContextSources(step, 2, recalled, "summary")
  await trackTrajectory(Effect.succeed(null), {
    sessionID: "ses_sources",
    kind: "step",
    model: { providerID: "opencode", id: "test" },
    request: step,
    tokens: () => undefined,
  }).pipe(Effect.runPromise)

  const [entry] = await readTrajectory("ses_sources")
  expect(entry.context?.categories.map((item) => item.kind)).toEqual([
    "system", "instructions", "policy", "checkpoint", "memory", "messages",
  ])
  expect(entry.context?.categories.find((item) => item.kind === "memory")?.tokens)
    .toBe(entry.context?.categories.find((item) => item.kind === "messages")?.tokens)
  expect(await fs.readFile(path.join(dir, "ses_sources.jsonl"), "utf8")).not.toContain(recalled)
})

test("keeps a session's trajectory however long it has sat untouched", async () => {
  const dir = await store("idle")
  const file = path.join(dir, "ses_idle.jsonl")
  const row =
    '{"messageID":"","kind":"step","time":1,"durationMs":1,"providerID":"opencode","modelID":"test","messages":[],"tools":[],"tokens":{"input":0,"output":0,"reasoning":0,"cache":{"read":0,"write":0}}}\n'
  await fs.writeFile(file, row)
  await fs.utimes(file, new Date(0), new Date(0))

  await record("ses_other")

  expect(await exists(file)).toBe(true)
  expect(await exists(path.join(dir, "ses_other.jsonl"))).toBe(true)
})

test("deletes the trajectory on request and tolerates doing it twice", async () => {
  const dir = await store("discard")
  const file = path.join(dir, "ses_gone.jsonl")

  await record("ses_gone")
  expect(await exists(file)).toBe(true)

  await discardTrajectory("ses_gone")
  expect(await exists(file)).toBe(false)
  await discardTrajectory("ses_gone")
})
