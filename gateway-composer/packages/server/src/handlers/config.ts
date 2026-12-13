import { Config } from "@opencode/core/config"
import { configuredRoles } from "@opencode/core/plugin/agent-roles"
import { ShellSelect } from "@opencode/core/shell/select"
import { Effect, type Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import type { Scope } from "@opencode/schema/config/settings-editor"
import { fields } from "@opencode/schema/config/settings-editor"
import { isRecord } from "@opencode/util/record"
import { ensureTrajectoryDirectory } from "@opencode/core/rsh-insights"
import { ProviderImport } from "@opencode/core/provider-import"

const providerIDs = (entries: readonly { readonly type: string }[]) =>
  new Set(
    entries.flatMap((entry) =>
      "info" in entry && isRecord(entry.info) && isRecord(entry.info.providers)
        ? Object.keys(entry.info.providers)
        : [],
    ),
  )


const edit = (scope: Scope, change?: Parameters<NonNullable<Config.Interface["editSettings"]>>[1]) =>
  Config.Service.use((config) =>
    (config.editSettings ? config.editSettings(scope, change) : Effect.fail(new Error("Settings editing is unavailable.")))
      .pipe(Effect.map((result) => {
        if (!isRecord(result)) return {}
        const sections: Record<string, string> = {}
        const values: Record<string, Schema.Json> = {}
        for (const [section, keys] of Object.entries(fields)) {
          const selected: Record<string, unknown> = {}
          for (const key of keys) {
            const value = key === "subagent_depth" && isRecord(result.experimental) ? result.experimental[key] : result[key]
            if (value !== undefined) selected[key] = value
          }
          sections[section] = JSON.stringify(selected, null, 2)
          values[section] = selected as Schema.Json
        }
        const mcp = isRecord(result.mcp) ? result.mcp.servers ?? {} : {}
        return { sections, values, mcp: mcp as Schema.Json }
      }), Effect.catch((error) => Effect.succeed({ error: error.message }))),
  )
const save = (scope: Scope, change: NonNullable<Parameters<typeof edit>[1]>) =>
  edit(scope, change).pipe(Effect.map((result) => "error" in result ? { error: result.error } : {}))

export const ConfigHandler = HttpApiBuilder.group(Api, "server.config", (handlers) =>
  handlers
    .handle(
      "config.provider-import.preview",
      Effect.fnUntraced(function* ({ params }) {
        const config = yield* Config.Service
        const existing = providerIDs(yield* config.entries())
        const entries = yield* Effect.promise(() => ProviderImport.preview(params.source))
        return entries.map((entry) => ({ ...entry, exists: existing.has(entry.id) }))
      }),
    )
    .handle(
      "config.provider-import.apply",
      Effect.fnUntraced(function* ({ params, payload }) {
        const config = yield* Config.Service
        if (!config.update) return yield* Effect.die(new Error("Config updates are unavailable"))
        const existing = providerIDs(yield* config.entries())
        const imported = payload.ids.filter((id) => !existing.has(id))
        const skipped = payload.ids.filter((id) => existing.has(id))
        const providers = yield* Effect.promise(() => ProviderImport.patches(params.source, imported))
        if (Object.keys(providers).length) yield* config.update({ providers }).pipe(Effect.orDie)
        return { imported: Object.keys(providers), skipped }
      }),
    )
    .handle("config.editor.read", ({ params }) => edit(params.scope))
    .handle("config.editor.section", ({ params, payload }) => save(params.scope, payload))
    .handle("config.editor.mcp", ({ params, payload }) => save(params.scope, payload))
    .handle("config.trajectoryDirectory", () =>
      Effect.tryPromise(ensureTrajectoryDirectory).pipe(
        Effect.map((directory) => ({ directory })),
        Effect.catch(() => Effect.succeed({ error: "Could not prepare the trajectory folder." })),
      ),
    )
    .handle("config.get", () => Config.Service.use((config) => config.entries()))
    .handle("config.roles", () => Config.Service.use((config) => Effect.map(config.entries(), configuredRoles)))
    .handle(
      "config.update",
      Effect.fnUntraced(function* (ctx) {
        const config = yield* Config.Service
        if (!config.update) return yield* Effect.die(new Error("Config updates are unavailable"))
        return yield* config.update(ctx.payload).pipe(Effect.orDie)
      }),
    )
    .handle(
      "config.shells",
      Effect.fnUntraced(function* () {
        const shell = yield* ShellSelect.Service
        if (!shell.list) return yield* Effect.die(new Error("Shell discovery is unavailable"))
        return yield* shell.list()
      }),
    ),
)
