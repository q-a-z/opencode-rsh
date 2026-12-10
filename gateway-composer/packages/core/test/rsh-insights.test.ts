import { afterAll, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import type { LLMRequest } from "@opencode/ai/effect"
import { discardTrajectory, readTrajectory, trackTrajectory } from "@opencode/core/rsh-insights"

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
