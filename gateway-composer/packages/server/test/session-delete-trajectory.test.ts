import { expect } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  )

it.live("deletes the trajectory file along with the session", () =>
  Effect.gen(function* () {
    const root = yield* Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "rsh-trajectory-")))
    process.env.OPENCODE_RSH_INSIGHTS_DIR = root
    const handler = yield* ServerFetch.make({
      app: { version: "test" },
      database: { path: ":memory:" },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const request = Effect.fnUntraced(function* (url: string, method: string, body?: unknown) {
      const response = yield* Effect.promise(() =>
        handler(
          new Request(`http://opencode.local${url}`, {
            method,
            headers: { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        ),
      )
      return {
        status: response.status,
        body: response.status === 204 ? undefined : yield* Effect.promise(() => response.json()),
      }
    })

    const created = yield* request("/api/session", "POST", {})
    const sessionID = (created.body as { data: { id: string } }).data.id
    // A row written by an earlier step: deleting the session must not leave it behind, since the store
    // is a file per session outside the database and nothing cascades it.
    const file = path.join(root, "trajectory", `${sessionID}.jsonl`)
    yield* Effect.promise(() => fs.mkdir(path.dirname(file), { recursive: true }))
    yield* Effect.promise(() => fs.writeFile(file, "{}\n"))
    expect(yield* Effect.promise(() => exists(file))).toBe(true)

    expect((yield* request(`/api/session/${sessionID}`, "DELETE")).status).toBe(204)

    expect(yield* Effect.promise(() => exists(file))).toBe(false)
    yield* Effect.promise(() => fs.rm(root, { recursive: true, force: true }))
    delete process.env.OPENCODE_RSH_INSIGHTS_DIR
  }).pipe(Effect.scoped),
)
