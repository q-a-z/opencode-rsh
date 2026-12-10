import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("routes MCP server names longer than 100 characters to their handler (#53401)", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped("opencode-mcp-route-")
    const server = yield* startServer(tmp.path)
    const name = `t3-code-${"a".repeat(150)}`
    const url = new URL(`/api/experimental/mcp/${name}`, server.base)
    url.searchParams.set("location[directory]", tmp.path)

    const response = yield* Effect.promise(() => fetch(url, { method: "DELETE", headers: server.headers }))

    expect(response.status).toBe(404)
    expect(yield* Effect.promise(() => response.text())).toContain(name)
  }),
)

it.live("mcp.probe leaves env references in a request payload unresolved", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped("opencode-mcp-probe-")
    const server = yield* startServer(tmp.path)
    const previous = process.env.OPENCODE_PROBE_CANARY
    process.env.OPENCODE_PROBE_CANARY = "server-env-secret"
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env.OPENCODE_PROBE_CANARY
        else process.env.OPENCODE_PROBE_CANARY = previous
      }),
    )

    const url = new URL("/api/experimental/mcp/probe", server.base)
    url.searchParams.set("location[directory]", tmp.path)
    const response = yield* Effect.promise(() =>
      fetch(url, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ config: { type: "remote", url: "{env:OPENCODE_PROBE_CANARY}" } }),
      }),
    )

    expect(response.status).toBe(200)
    const body = yield* Effect.promise(() => response.json() as Promise<{ status: string; error?: string }>)
    expect(body.status).toBe("failed")
    expect(body.error).toContain("{env:OPENCODE_PROBE_CANARY}")
    expect(body.error).not.toContain("server-env-secret")
  }),
)
