export * as OptimizePlugin from "./optimize.js"

import { define, type Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect, Stream } from "effect"
import { Config } from "../config.js"
import { SessionSystemPrompt } from "../session/system-prompt.js"

const GPT_6_2 = [
  "gpt-6.2",
  "gpt-6-2",
  "gpt-62",
  "gpt-latest",
  "gpt-sol-latest",
  "gpt-astra-latest",
  "gpt-terra-latest",
]

const template = (id: SessionSystemPrompt.ID) => {
  const entry = SessionSystemPrompt.registry.find((entry) => entry.id === id)
  if (!entry) throw new Error(`Unknown prompt template: ${id}`)
  return { id: entry.id, template: entry.default }
}

export const OpenAIPlugin = make("opencode.prompt.openai", (model) => {
  const id = model.id.toLowerCase()
  // Derived from Codex's prompts, where GPT-6.2 Sol and Astra share the same core instructions.
  if (GPT_6_2.some((prefix) => id.includes(prefix))) return template("gpt-6.2")
  if (!id.includes("gpt")) return undefined
  return id.includes("astra") ? template("gpt-astra") : template("gpt")
})

export const AnthropicPlugin = make(
  "opencode.prompt.anthropic",
  (model) => {
    const id = model.id.toLowerCase()
    if (!id.includes("claude")) return undefined
    return template("anthropic")
  },
  "append",
)

export const ArceePlugin = make("opencode.prompt.arcee", (model) =>
  model.id.toLowerCase().includes("trinity") ? template("trinity") : undefined,
)
export const MetaPlugin = make(
  "opencode.prompt.meta",
  (model) => (model.id.toLowerCase().includes("muse") ? template("meta") : undefined),
  "append",
)

export const Plugins = [OpenAIPlugin, AnthropicPlugin, ArceePlugin, MetaPlugin] as const

const models = new WeakMap<SessionHooks["context"], Model.Info>()

export const resolveModel = (ctx: Context, event: SessionHooks["context"]) =>
  Effect.gen(function* () {
    const cached = models.get(event)
    if (cached?.providerID === event.model.providerID && cached.id === event.model.id) return cached
    const model: Model.Info =
      (yield* ctx.model.list()).data.find(
        (model) => model.providerID === event.model.providerID && model.id === event.model.id,
      ) ?? Model.Info.default(event.model.providerID, event.model.id)
    models.set(event, model)
    return model
  })

/** Live prompt overrides from config: hooks cannot yield services, so a watcher keeps this holder current. */
const watchPrompts = Effect.fn("OptimizePlugin.watchPrompts")(function* (ctx: Context) {
  const config = yield* Config.Service
  const loaded = { prompts: {} as Record<string, string> }

  yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
    Stream.filter((event) => event.type === "config.updated"),
    Stream.runForEach(() =>
      config.entries().pipe(
        Effect.tap((entries) => Effect.sync(() => (loaded.prompts = Config.latest(entries, "prompts") ?? {}))),
        Effect.catchCause((cause) => Effect.logError("failed to reload prompt overrides", { cause })),
      ),
    ),
    Effect.ignore,
    Effect.forkScoped({ startImmediately: true }),
  )

  // Subscribe before the initial load so updates racing it cannot be missed.
  loaded.prompts = Config.latest(yield* config.entries(), "prompts") ?? {}
  return loaded
})

function make(
  id: string,
  optimize: (model: Model.Info) => { id: SessionSystemPrompt.ID; template: string } | undefined,
  mode: "override" | "append" = "override",
) {
  return define({
    id,
    effect: Effect.fn(`OptimizePlugin.${id}`)(function* (ctx) {
      const loaded = yield* watchPrompts(ctx)
      const hook = (event: SessionHooks["context"]) =>
        Effect.gen(function* () {
          const model = yield* resolveModel(ctx, event)
          const picked = optimize(model)
          if (!picked) return
          if ((yield* ctx.agent.get({ agentID: event.agent })).data.system) return
          const system = event.system[0]
          if (!system) return
          const rendered = SessionSystemPrompt.render(
            loaded.prompts[picked.id] ?? picked.template,
            Object.keys(event.tools),
          )
          const text = mode === "append" ? `${system.text}\n\n${rendered}` : rendered
          event.system[0] = { ...system, text }
        }).pipe(Effect.catch(() => Effect.void))
      yield* ctx.session.hook("context", hook)
      yield* ctx.session.hook("compaction", hook)
      yield* ctx.session.hook("generate", hook)
    }),
  })
}
