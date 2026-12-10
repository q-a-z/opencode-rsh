import fs from "fs"
import os from "os"
import path from "path"

export type MemoryRequest = { id: number; op: string; scope: string; body: Record<string, unknown> }

/**
 * A stand-in for the Graph Memories worker. `rsh-memory` caches one child per process, so every test file that
 * reaches the store shares this single stub: it answers each op from `answers.json` beside itself and appends
 * every request it served to `requests.jsonl`. An op with no answer replies `null`, which is what a store with
 * nothing configured returns, and `settings` merged over the shipped defaults is how `memorySettings` reads it.
 *
 * Import it at module scope: `memoryEnabled` reads the binary path each time the tool graph is built, and
 * creating this fixture is what points that path here.
 */
const directory = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rsh-memory-worker-")), "rsh-insights")
fs.mkdirSync(directory, { recursive: true })
const answersFile = path.join(directory, "answers.json")
const logFile = path.join(directory, "requests.jsonl")
const binary = path.join(directory, "opencode-rsh-memory")
fs.writeFileSync(
  binary,
  `#!/usr/bin/env ${process.execPath}
const fs = require("node:fs")
const path = require("node:path")
const dir = path.dirname(fs.realpathSync(process.argv[1]))
const readline = require("node:readline")
readline.createInterface({ input: process.stdin }).on("line", (text) => {
  const request = JSON.parse(text)
  fs.appendFileSync(path.join(dir, "requests.jsonl"), text + "\\n")
  let result = null
  try {
    const answers = JSON.parse(fs.readFileSync(path.join(dir, "answers.json"), "utf8"))
    if (request.op in answers) result = answers[request.op]
  } catch {}
  process.stdout.write(JSON.stringify({ id: request.id, result }) + "\\n")
})
`,
  { mode: 0o755 },
)
process.env.OPENCODE_RSH_MEMORY_BINARY = binary

export const memoryWorker = {
  binary,
  /** A path the worker would not be found at, for the case where the build ships without it. */
  absent: path.join(directory, "opencode-rsh-memory-missing"),
  reply: (answers: Record<string, unknown>) => fs.writeFileSync(answersFile, JSON.stringify(answers)),
  requests: () =>
    fs.existsSync(logFile)
      ? fs
          .readFileSync(logFile, "utf8")
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => JSON.parse(line) as MemoryRequest)
      : [],
  /** Back to an unconfigured store that answered nothing yet. */
  clear: () => {
    fs.rmSync(answersFile, { force: true })
    fs.rmSync(logFile, { force: true })
  },
}
