export * as ProviderProbe from "./provider-probe.js"

import { Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { Provider } from "./provider.js"
import { Credential } from "./credential.js"
import { Integration } from "./integration.js"
import { Model } from "./model.js"

// Probing a cold or tunnelled host can take several seconds; keep it bounded so the settings UI never hangs.
const requestTimeout = "10 seconds"

/** The provider package that speaks an API mode. */
export function modePackage(mode: Provider.ApiMode) {
  if (mode === "anthropic") return "@opencode/ai/providers/anthropic-compatible"
  if (mode === "chat") return "@opencode/ai/providers/openai-compatible-responses"
  return "@opencode/ai/providers/openai-compatible"
}

/** The API mode a provider package speaks. */
export function packageMode(name: string | undefined): Provider.ApiMode {
  if (name?.includes("anthropic")) return "anthropic"
  if (name === "@opencode/ai/providers/openai-compatible-responses") return "chat"
  return "completions"
}

const RemoteList = Schema.Struct({
  data: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.optional(Schema.String),
        display_name: Schema.optional(Schema.String),
      }),
    ),
  ),
  // Google-style listings name each entry "models/<id>".
  models: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String }))),
})

export interface Resolved {
  readonly baseURL: string | undefined
  readonly apiKey: string | undefined
  readonly mode: Provider.ApiMode
}

/**
 * Resolves a probe target from the stored provider, its config settings and its active credential.
 * Explicit input fields win over everything stored.
 */
export const resolve = Effect.fn("ProviderProbe.resolve")(function* (
  input: Provider.ConnectionInput,
): Effect.fn.Return<Resolved, never, Provider.Service | Credential.Service | Integration.Service> {
  if (!input.providerID) return { baseURL: input.baseURL, apiKey: input.apiKey, mode: input.mode ?? "completions" }
  const providers = yield* Provider.Service
  const provider = yield* providers.get(input.providerID)
  const settings = provider?.settings
  const storedURL = typeof settings?.baseURL === "string" ? settings.baseURL : undefined
  const storedKey = yield* storedApiKey(provider?.integrationID ?? input.providerID).pipe(
    Effect.orElseSucceed(() => undefined),
  )
  const saved = (typeof settings?.apiKey === "string" ? settings.apiKey : undefined) ?? storedKey
  return {
    baseURL: input.baseURL ?? storedURL,
    // A base URL from the request goes out without the credential saved for the provider: the probe would
    // hand that secret to whichever host the caller named, including a link-local metadata service. An
    // override that keeps the saved origin still uses it, and input.apiKey is the caller's own credential
    // for the URL it chose alongside, which is how a provider not saved yet gets probed.
    apiKey: input.apiKey ?? (keepsSavedOrigin(input.baseURL, storedURL) ? saved : undefined),
    mode: input.mode ?? packageMode(provider?.package),
  }
})

/** Whether a request-supplied base URL still points at the origin the saved credential belongs to. */
function keepsSavedOrigin(override: string | undefined, saved: string | undefined) {
  if (!override) return true
  if (!saved || !URL.canParse(override) || !URL.canParse(saved)) return false
  return new URL(override).origin === new URL(saved).origin
}

const storedApiKey = Effect.fnUntraced(function* (integrationID: string) {
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service
  // The integration's first credential connection is its active one.
  const connection = (yield* integrations.get(Integration.ID.make(integrationID)))?.connections.find(
    (item) => item.type === "credential",
  )
  if (!connection) return undefined
  const stored = yield* credentials.get(Credential.ID.make(connection.id))
  if (stored?.value.type === "key") return stored.value.key
  if (stored?.value.type === "oauth") return stored.value.access
  return undefined
})

/** Fetches the model list the resolved endpoint serves. */
export const fetchModels = Effect.fn("ProviderProbe.fetchModels")(function* (resolved: {
  readonly baseURL: string
  readonly apiKey?: string
  readonly mode: Provider.ApiMode
}) {
  const client = yield* HttpClient.HttpClient
  const url = `${resolved.baseURL.replace(/\/+$/, "")}/models`
  if (!isHttpRequest(url)) return { status: undefined, models: [] as const, error: "Use an HTTP or HTTPS provider base URL." }
  const request = HttpClientRequest.get(url).pipe(
    HttpClientRequest.acceptJson,
    resolved.mode === "anthropic"
      ? (request) =>
          request.pipe(
            HttpClientRequest.setHeaders({
              "anthropic-version": "2023-06-01",
              ...(resolved.apiKey ? { "x-api-key": resolved.apiKey } : {}),
            }),
          )
      : (request) =>
          resolved.apiKey ? request.pipe(HttpClientRequest.bearerToken(resolved.apiKey)) : request,
  )
  // redirect: error, because the credential above rides on this request: a followed redirect would present
  // it to whatever host the provider names. The client TLS path applies the same rule
  // (packages/core/src/effect/app-node-platform.ts).
  const response = yield* client
    .execute(request)
    .pipe(Effect.timeout(requestTimeout), Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }))
  const body = yield* response.text.pipe(Effect.timeout(requestTimeout))
  if (response.status < 200 || response.status >= 300)
    return { status: response.status, models: [] as const, error: summarize(body) }
  const parsed = Schema.decodeUnknownOption(RemoteList)(JSON.parse(body))
  const models = parsed._tag === "None" ? [] : remoteModels(parsed.value)
  return { status: response.status, models, error: undefined }
})

function remoteModels(list: typeof RemoteList.Type) {
  const data = (list.data ?? []).map((model) => ({ id: model.id, name: model.name ?? model.display_name }))
  if (data.length > 0) return data
  return (list.models ?? []).map((model) => {
    const id = model.name.replace(/^models\//, "")
    return { id, name: undefined }
  })
}

function isHttpRequest(url: string) {
  if (!URL.canParse(url)) return false
  const protocol = new URL(url).protocol
  return protocol === "http:" || protocol === "https:"
}

function summarize(body: string) {
  const text = body.replace(/\s+/g, " ").trim()
  return text.length === 0 ? undefined : text.slice(0, 300)
}

/** Probes a provider connection: the base URL answers and its credential is accepted. */
export const test = Effect.fn("ProviderProbe.test")(function* (
  input: Provider.ConnectionInput,
): Effect.fn.Return<Provider.TestResult, never, Provider.Service | Credential.Service | Integration.Service | HttpClient.HttpClient> {
  const resolved = yield* resolve(input)
  const baseURL = resolved.baseURL
  if (!baseURL || !URL.canParse(baseURL))
    return { ok: false, error: "No base URL configured" }
  const result = yield* fetchModels({ ...resolved, baseURL }).pipe(
    Effect.catch((error) => Effect.succeed({ status: undefined, models: [] as const, error: String(error) })),
  )
  const ok = result.status !== undefined && result.status >= 200 && result.status < 300
  return {
    ok,
    status: result.status,
    models: ok ? result.models.length : undefined,
    error: ok ? undefined : (result.error ?? "Connection failed"),
  }
})

/** Lists the models a provider serves, enriched with models.dev details when the model is known there. */
export const models = Effect.fn("ProviderProbe.models")(function* (
  input: Provider.ConnectionInput,
): Effect.fn.Return<
  readonly Provider.RemoteModel[],
  never,
  Provider.Service | Credential.Service | Integration.Service | Model.Service | HttpClient.HttpClient
> {
  const resolved = yield* resolve(input)
  const baseURL = resolved.baseURL
  if (!baseURL || !URL.canParse(baseURL)) return []
  const result = yield* fetchModels({ ...resolved, baseURL }).pipe(
    Effect.catch((error) => Effect.succeed({ status: undefined, models: [] as const, error: String(error) })),
  )
  const known = yield* knownModels(input.providerID).pipe(Effect.orElseSucceed(() => new Map()))
  return result.models.map((model) => {
    const details = known.get(model.id)
    return {
      id: model.id,
      name: model.name ?? details?.name,
      known: details !== undefined,
      context: details?.context,
      vision: details?.vision,
      reasoning: details?.reasoning,
    }
  })
})

type KnownModel = { readonly name: string; readonly context?: number; readonly vision: boolean; readonly reasoning: boolean }

/** Indexes every catalog model by ID, preferring the provider's own models when it has them. */
const knownModels = Effect.fnUntraced(function* (providerID: Provider.ID | undefined) {
  const models = yield* Model.Service
  const all = yield* models.all()
  const map = new Map<string, KnownModel>()
  for (const model of [...all].toSorted((a, b) =>
    providerID ? Number(b.providerID === providerID) - Number(a.providerID === providerID) : 0,
  )) {
    if (map.has(model.modelID)) continue
    map.set(model.modelID, {
      name: model.name,
      context: model.limit.context > 0 ? model.limit.context : undefined,
      vision: model.capabilities.input.includes("image"),
      reasoning: (model.variants?.length ?? 0) > 0,
    })
  }
  return map
})
