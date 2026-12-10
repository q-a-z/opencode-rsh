import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Provider } from "@opencode/core/provider"
import { ProviderProbe } from "@opencode/core/provider-probe"

const id = Provider.ID.make("acme")
const saved = { ...Provider.Info.empty(id), settings: { baseURL: "https://api.acme.test/v1", apiKey: "saved-secret" } }

// Only resolve's provider lookup and the credential search matter here; everything else on those two
// services is unreachable, so it dies if a change ever calls it.
const layer = Layer.mergeAll(
  Layer.mock(Provider.Service)({ get: () => Effect.succeed(saved) }),
  Layer.mock(Integration.Service)({
    revision: () => 0,
    get: () => Effect.succeed(undefined),
    connection: {
      active: () => Effect.die("unused"),
      resolve: () => Effect.die("unused"),
      key: () => Effect.die("unused"),
      external: () => Effect.die("unused"),
      activate: () => Effect.die("unused"),
      remove: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
    },
    oauth: {
      connect: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      complete: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
    command: {
      connect: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
  }),
  Layer.mock(Credential.Service)({}),
)

describe("ProviderProbe", () => {
  test("resolve keeps a saved credential on the origin it was saved for", async () => {
    const resolve = (input: Provider.ConnectionInput) => Effect.runPromise(ProviderProbe.resolve(input).pipe(Effect.provide(layer)))

    expect(await resolve({ providerID: id })).toEqual({
      baseURL: "https://api.acme.test/v1",
      apiKey: "saved-secret",
      mode: "completions",
    })
    // The same origin with another path still gets the saved key.
    expect((await resolve({ providerID: id, baseURL: "https://api.acme.test/v2" })).apiKey).toBe("saved-secret")
    // A host from the request does not: it would receive the secret as the bearer token of the model list.
    expect((await resolve({ providerID: id, baseURL: "http://169.254.169.254/latest/meta-data" })).apiKey).toBeUndefined()
    expect((await resolve({ providerID: id, baseURL: "https://evil.test/?next=api.acme.test" })).apiKey).toBeUndefined()
    // The caller can still probe a provider it has not saved, with a key it holds.
    expect(await resolve({ providerID: id, baseURL: "https://evil.test", apiKey: "typed-key" })).toEqual({
      baseURL: "https://evil.test",
      apiKey: "typed-key",
      mode: "completions",
    })
  })

  test("fetchModels refuses a base URL that is not HTTP or HTTPS", async () => {
    const result = await Effect.runPromise(
      ProviderProbe.fetchModels({ baseURL: "file:///etc/passwd", apiKey: "saved-secret", mode: "completions" }).pipe(
        Effect.provide(FetchHttpClient.layer),
      ),
    )

    expect(result.status).toBeUndefined()
    expect(result.error).toContain("HTTP or HTTPS")
  })

  test("fetchModels does not carry a credential through a redirect", async () => {
    const reached: string[] = []
    const served = Bun.serve({
      port: 0,
      fetch(request) {
        reached.push(request.headers.get("x-api-key") ?? "none")
        return Response.json({ data: [{ id: "gpt-nowhere" }] })
      },
    })
    const redirecting = Bun.serve({
      port: 0,
      fetch() {
        return new Response(null, { status: 302, headers: { location: served.url.href } })
      },
    })
    try {
      // An anthropic-mode probe keys itself with x-api-key, which fetch keeps across a cross-origin
      // redirect, unlike the bearer token.
      const outcome = await Effect.runPromise(
        ProviderProbe.fetchModels({
          baseURL: redirecting.url.origin,
          apiKey: "saved-secret",
          mode: "anthropic",
        }).pipe(
          Effect.map(() => "connected"),
          Effect.catch(() => Effect.succeed("refused")),
          Effect.provide(FetchHttpClient.layer),
        ),
      )

      expect(outcome).toBe("refused")
      expect(reached).toEqual([])
    } finally {
      served.stop()
      redirecting.stop()
    }
  })
})
