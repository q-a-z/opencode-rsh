export * as Provider from "./provider.js"

import { Effect, Schema } from "effect"
import { Integration } from "./integration.js"
import { ProviderCompatibility } from "./model-compatibility.js"
import { optional, statics } from "./schema.js"
import { ephemeral, inventory } from "./event.js"

export const ID = Schema.String.pipe(
  Schema.brand("Provider.ID"),
  Schema.annotate({ identifier: "Provider.ID" }),
  statics((schema) => ({
    opencode: schema.make("opencode"),
    anthropic: schema.make("anthropic"),
    openai: schema.make("openai"),
    google: schema.make("google"),
    googleVertex: schema.make("google-vertex"),
    githubCopilot: schema.make("github-copilot"),
    claudeAgent: schema.make("claude-agent"),
    amazonBedrock: schema.make("amazon-bedrock"),
    azure: schema.make("azure"),
    openrouter: schema.make("openrouter"),
    mistral: schema.make("mistral"),
    gitlab: schema.make("gitlab"),
  })),
)
export type ID = typeof ID.Type

const Updated = ephemeral({ type: "provider.updated", schema: {} })
export const Event = { Updated, Definitions: inventory(Updated) }

export const Package = Schema.String
export type Package = typeof Package.Type

export const Activation = Schema.Literals(["auto", "enabled", "disabled"])
export type Activation = typeof Activation.Type

export const Compaction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("summary") }),
  Schema.Struct({ type: Schema.Literal("native") }),
])
  .pipe(Schema.toTaggedUnion("type"))
  .annotate({ identifier: "Provider.Compaction" })
export type Compaction = typeof Compaction.Type

/** "websocket" on a route without a WebSocket channel warns and falls back to HTTP. */
export const Transport = Schema.Literals(["http", "websocket"]).annotate({ identifier: "Provider.Transport" })
export type Transport = typeof Transport.Type

/** Prompt-cache lifetime such as "5m", "30m", "1h" or "24h", in models.dev's duration format. */
export const CacheTTL = Schema.TemplateLiteral([Schema.Number, Schema.Literals(["ms", "s", "m", "h", "d"])])
  .check(Schema.isPattern(/^\d+(ms|s|m|h|d)$/))
  .annotate({ identifier: "Provider.CacheTTL" })
export type CacheTTL = typeof CacheTTL.Type

/** Keep-alive requests for this provider's or model's sessions; overrides the top-level `warming`. */
export const CacheWarming = Schema.Union([
  Schema.Boolean,
  Schema.Struct({
    // Settings hold JSON, so durations stay strings here; the warming plugin parses them.
    interval: Schema.Union([Schema.Literal("auto"), Schema.String])
      .pipe(optional)
      .annotate({ description: 'Duration such as "4 minutes", or "auto" (default) for 90% of the model\'s cache.ttl' }),
    duration: Schema.String.pipe(optional).annotate({ description: 'Duration such as "30 minutes"' }),
  }),
]).annotate({ identifier: "Provider.CacheWarming" })
export type CacheWarming = typeof CacheWarming.Type

/** Prompt-cache settings. `ttl` is sent to the provider as given; each provider accepts its own set. */
export const Cache = Schema.Struct({
  ttl: CacheTTL.pipe(optional),
  warming: CacheWarming.pipe(optional),
}).annotate({ identifier: "Provider.Cache" })
export type Cache = typeof Cache.Type

/** HTTP request body compression; only endpoints known to decode it should enable it. */
export const Encoding = Schema.Literals(["zstd", "gzip", "none"]).annotate({ identifier: "Provider.Encoding" })
export type Encoding = typeof Encoding.Type

const Timeout = Schema.Union([Schema.Finite, Schema.Literal(false)]).pipe(optional)

/** Client certificate for gateways that require mutual TLS. Values are PEM text; use `{file:...}` to read a file. */
export const Tls = Schema.Struct({
  cert: Schema.String.annotate({ description: "PEM client certificate, usually `{file:/path/to/client.pem}`" }),
  key: Schema.String.annotate({ description: "PEM private key, usually `{file:/path/to/client.key}`" }),
  passphrase: Schema.String.pipe(optional).annotate({ description: "Passphrase for an encrypted private key" }),
}).annotate({ identifier: "Provider.Tls" })
export type Tls = typeof Tls.Type

// The named fields are the settings OpenCode reads itself; every other key is a provider option for the provider package.
export const Settings = Schema.StructWithRest(
  Schema.Struct({
    timeout: Timeout,
    headerTimeout: Timeout,
    chunkTimeout: Timeout,
    compaction: Compaction.pipe(optional),
    cache: Cache.pipe(optional),
    transport: Transport.pipe(optional),
    encoding: Encoding.pipe(optional),
    tls: Tls.pipe(optional),
  }),
  [Schema.Record(Schema.String, Schema.Any)],
).annotate({ identifier: "Provider.Settings" })
export type Settings = typeof Settings.Type

export const Overlays = {
  settings: Settings.pipe(optional),
  headers: Schema.Record(Schema.String, Schema.String).pipe(optional),
  body: Schema.Record(Schema.String, Schema.Any).pipe(optional),
}

export interface Request extends Schema.Schema.Type<typeof Request> {}
export const Request = Schema.Struct({
  settings: Settings.pipe(Schema.withConstructorDefault(Effect.succeed({}))),
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.Record(Schema.String, Schema.Any),
}).annotate({ identifier: "Provider.Request" })

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  canonical: ID.pipe(optional),
  integrationID: Integration.ID.pipe(optional),
  name: Schema.String,
  activation: Activation,
  package: Package,
  /** Inherited by every model of this provider; model compatibility overrides individual fields. */
  compatibility: ProviderCompatibility.pipe(optional),
  ...Overlays,
})
  .annotate({ identifier: "Provider.Info" })
  .pipe(
    statics(() => ({
      empty: (id: ID): Info => ({ id, name: id, activation: "auto", package: "" }),
    })),
  )

/** The API protocol a provider speaks: OpenAI Responses, OpenAI Chat Completions, or Anthropic Messages. */
export const ApiMode = Schema.Literals(["chat", "completions", "anthropic"]).annotate({
  identifier: "Provider.ApiMode",
})
export type ApiMode = typeof ApiMode.Type

/**
 * Connection details for probing a provider. `providerID` resolves the stored provider and its
 * credential; `baseURL`, `apiKey` and `mode` override what it resolves to, or stand alone for a
 * provider that is not saved yet.
 */
export interface ConnectionInput extends Schema.Schema.Type<typeof ConnectionInput> {}
export const ConnectionInput = Schema.Struct({
  providerID: ID.pipe(optional),
  baseURL: Schema.String.pipe(optional),
  apiKey: Schema.String.pipe(optional),
  mode: ApiMode.pipe(optional),
}).annotate({ identifier: "Provider.ConnectionInput" })

export interface TestResult extends Schema.Schema.Type<typeof TestResult> {}
export const TestResult = Schema.Struct({
  ok: Schema.Boolean,
  /** HTTP status the provider answered with, when it answered at all. */
  status: Schema.Int.pipe(optional),
  /** How many models the provider listed, when it listed any. */
  models: Schema.Int.pipe(optional),
  /** Human-readable failure reason. */
  error: Schema.String.pipe(optional),
}).annotate({ identifier: "Provider.TestResult" })

/** A model a provider serves, enriched with models.dev details when the model is known there. */
export interface RemoteModel extends Schema.Schema.Type<typeof RemoteModel> {}
export const RemoteModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String.pipe(optional),
  /** Whether the model was found in the models.dev catalog. */
  known: Schema.Boolean,
  context: Schema.Int.pipe(optional),
  vision: Schema.Boolean.pipe(optional),
  reasoning: Schema.Boolean.pipe(optional),
}).annotate({ identifier: "Provider.RemoteModel" })

export interface RemoteModels extends Schema.Schema.Type<typeof RemoteModels> {}
export const RemoteModels = Schema.Struct({
  models: Schema.Array(RemoteModel),
}).annotate({ identifier: "Provider.RemoteModels" })
