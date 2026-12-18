export * as ProviderProbe from "./provider-probe.js"

import { Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { Config } from "./config.js"
import { ManagedPolicy } from "./managed-policy.js"
import { Credential } from "./credential.js"
import { Integration } from "./integration.js"
import { Provider } from "./provider.js"

const Catalog = Schema.fromJsonString(Schema.Struct({
  data: Schema.Array(Schema.Struct({
    id: Schema.String,
    name: Schema.optionalKey(Schema.String),
    display_name: Schema.optionalKey(Schema.String),
  })),
}))

export const models = Effect.fn("ProviderProbe.models")(function* (id: Provider.ID) {
  const config = yield* Config.Service
  const policy = ManagedPolicy.match(ManagedPolicy.statements(yield* config.entries()), "provider.use", id)
  if (policy?.effect === "deny") return { error: policy.message }
  const providers = yield* Provider.Service
  const provider = yield* providers.get(id)
  const baseURL = provider?.settings?.baseURL
  if (!provider || typeof baseURL !== "string" || !URL.canParse(baseURL)) return { error: "No HTTP(S) base URL configured." }
  const url = new URL(baseURL)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    return { error: "Use an HTTP(S) base URL without credentials in the address." }

  url.pathname = url.pathname.replace(/\/+$/, "") + "/models"
  url.hash = ""
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service
  const connection = (yield* integrations.get(Integration.ID.make(provider.integrationID ?? id)))?.connections.find(
    (item) => item.type === "credential",
  )
  const stored = connection ? (yield* credentials.get(Credential.ID.make(connection.id)))?.value : undefined
  const key = provider.settings?.apiKey ?? (stored?.type === "key" ? stored.key : stored?.type === "oauth" ? stored.access : undefined)
  const anthropic = provider.package?.includes("anthropic")
  const request = HttpClientRequest.get(url.toString()).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.setHeaders({
      ...(anthropic ? { "anthropic-version": "2023-06-01" } : {}),
      ...(typeof key === "string" && key ? (anthropic ? { "x-api-key": key } : { authorization: `Bearer ${key}` }) : {}),
      ...provider.headers,
    }),
  )
  const client = yield* HttpClient.HttpClient
  return yield* Effect.gen(function* () {
    const response = yield* client.execute(request)
    if (response.status < 200 || response.status >= 300) return { error: `Provider returned HTTP ${response.status}.` }
    const catalog = yield* Schema.decodeUnknownEffect(Catalog)(yield* response.text)
    return {
      models: catalog.data.map((item) => ({ id: item.id, name: item.name ?? item.display_name ?? item.id })),
    }
  }).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed(() => ({ error: "Could not read the provider model catalog." })),
  )
})
