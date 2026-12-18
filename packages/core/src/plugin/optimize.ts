export * as OptimizePlugin from "./optimize.js"

import { define, type Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect, Option, Stream } from "effect"
import { Config } from "../config.js"
import { SessionSystemPrompt } from "../session/system-prompt.js"

const GPT_6_2 = ["gpt-6.2", "gpt-6-2", "gpt-62", "gpt-latest", "gpt-sol-latest", "gpt-terra-latest"]

type ModelMatch = { readonly id: string; readonly name?: string; readonly family?: string }
type Mode = "override" | "append" | "after-first-line"
type Rule = {
  readonly optimize: (model: ModelMatch) => SessionSystemPrompt.PromptID | undefined
  readonly mode: Mode
}

const rules: Array<Rule> = []
export const OpenAIPlugin = make("opencode.prompt.openai", (model) => {
  const id = model.id.toLowerCase()
  if (id.includes("gpt-astra-latest")) return "gpt-astra-6.3"
  // Derived from Codex's prompts, where GPT-6.2 Sol and Astra share the same core instructions.
  if (GPT_6_2.some((prefix) => id.includes(prefix))) return "gpt-6.2"
  if (!id.includes("gpt")) return undefined
  if (!id.includes("astra")) return "gpt"
  const match = id.match(/gpt-(\d)(?:[.-]?(\d+))?-astra\b/)
  if (!match) return "gpt-astra"
  const major = Number(match[1])
  const minor = Number(match[2] ?? 0)
  return major > 6 || (major === 6 && minor >= 3) ? "gpt-astra-6.3" : "gpt-astra"
})

export const AnthropicPlugin = make(
  "opencode.prompt.anthropic",
  (model) => {
    const id = model.id.toLowerCase()
    if (!id.includes("claude")) return undefined
    return "anthropic"
  },
  "append",
)

export const ArceePlugin = make("opencode.prompt.arcee", (model) =>
  model.id.toLowerCase().includes("trinity") ? "trinity" : undefined,
)
export const MetaPlugin = make("opencode.prompt.meta", [
  {
    optimize: (model) => (model.id.toLowerCase().includes("muse-ember") ? "meta-ember" : undefined),
    mode: "after-first-line",
  },
  {
    optimize: (model) => (model.id.toLowerCase().includes("muse") ? "meta" : undefined),
    mode: "append",
  },
])
export const KimiPlugin = make(
  "opencode.prompt.kimi",
  (model) => {
    // models.dev families are kimi, kimi-code, kimi-pro and kimi-free. Some Kimi ids (k3, k3.1-pro, nw-large) carry
    // no "kimi", while a model outside the family can (kimiko). A catalogued model is decided by its family alone;
    // the id or name only covers models without one, such as custom providers.
    const family = model.family?.toLowerCase()
    if (family) return family.startsWith("kimi") ? "kimi" : undefined
    return `${model.id} ${model.name ?? ""}`.toLowerCase().includes("kimi") ? "kimi" : undefined
  },
  "append",
)

export const Plugins = [OpenAIPlugin, AnthropicPlugin, ArceePlugin, MetaPlugin, KimiPlugin] as const

function combine(text: string, rendered: string, mode: Mode) {
  if (mode === "override") return rendered
  if (mode === "append") return `${text}\n\n${rendered}`
  const newline = text.indexOf("\n")
  if (newline === -1) return `${text}\n\n${rendered}`
  const head = text.slice(0, newline)
  const tail = text.slice(newline + 1).replace(/^\n+/, "")
  if (!tail) return `${head}\n\n${rendered}`
  return `${head}\n\n${rendered.trimEnd()}\n\n${tail}`
}

function applyRules(
  base: string,
  model: ModelMatch,
  toolNames: readonly string[],
  list: readonly Rule[],
  overrides: Readonly<Record<string, string>> = {},
) {
  return list.reduce((text, rule) => {
    const id = rule.optimize(model)
    if (!id) return text
    const template = overrides[id] ?? SessionSystemPrompt.prompts[id]
    return combine(text, SessionSystemPrompt.render(template, [...toolNames]), rule.mode)
  }, base)
}

/** Pure single-source-of-truth prompt transform matching the registered `make()` plugins above. */
export function apply(base: string, model: ModelMatch, toolNames: readonly string[]): string {
  return applyRules(base, model, toolNames, rules)
}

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

function make(id: string, input: readonly Rule[] | Rule["optimize"], mode: Mode = "override") {
  const pluginRules = typeof input === "function" ? [{ optimize: input, mode }] : input
  rules.push(...pluginRules)
  return define({
    id,
    effect: Effect.fn(`OptimizePlugin.${id}`)(function* (ctx) {
      const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
      let overrides: Readonly<Record<string, string>> = {}
      const refresh = config?.entries().pipe(
        Effect.tap((entries) => Effect.sync(() => { overrides = Config.latest(entries, "prompts") ?? {} })),
        Effect.catchCause((cause) => Effect.logError("failed to reload prompt overrides", { cause })),
      )
      if (refresh) {
        yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
          Stream.runForEach(() => refresh),
          Effect.ignore,
          Effect.forkScoped({ startImmediately: true }),
        )
        yield* refresh
      }
      const hook = (event: SessionHooks["context"]) =>
        Effect.gen(function* () {
          const model = yield* resolveModel(ctx, event)
          if (!pluginRules.some((rule) => rule.optimize(model))) return
          if ((yield* ctx.agent.get({ agentID: event.agent })).data.system) return
          const system = event.system[0]
          if (!system) return
          const text = applyRules(system.text, model, Object.keys(event.tools), pluginRules, overrides)
          event.system[0] = { ...system, text }
        }).pipe(Effect.catch(() => Effect.void))
      yield* ctx.session.hook("context", hook)
      yield* ctx.session.hook("compaction", hook)
      yield* ctx.session.hook("generate", hook)
    }),
  })
}
