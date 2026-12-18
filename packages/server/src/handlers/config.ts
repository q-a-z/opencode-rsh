import { ensureTrajectoryDirectory } from "@opencode/core/rsh-insights"
import { ProviderImport } from "@opencode/core/provider-import"
import { Global } from "@opencode/util/global"
import { configuredRoles } from "@opencode/core/plugin/agent-roles"
import { ConflictError, InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Config } from "@opencode/core/config"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import { ShellSelect } from "@opencode/core/shell/select"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const ConfigHandler = HttpApiBuilder.group(Api, "server.config", (handlers) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    return handlers
      .handle("config.get", () => Config.Service.use((config) => config.entries()))
      .handle("config.previewProviderImport", Effect.fnUntraced(function* ({ params }) {
        const config = yield* Config.Service
        const existing = new Set((yield* config.entries()).flatMap((entry) =>
          entry.type === "document" ? Object.keys(entry.info.providers ?? {}) : [],
        ))
        return yield* Effect.tryPromise({
          try: async () => (await ProviderImport.preview(global.home, params.source)).map((item) => ({
            ...item,
            exists: existing.has(item.id),
          })),
          catch: () => new InvalidRequestError({ message: "Could not read the selected provider configuration." }),
        })
      }))
      .handle("config.applyProviderImport", Effect.fnUntraced(function* ({ params, payload }) {
        const config = yield* Config.Service
        if (!config.importProviders) return yield* new InvalidRequestError({ message: "Provider import is unavailable." })
        const providers = yield* Effect.tryPromise({
          try: () => ProviderImport.patches(global.home, params.source, payload.ids),
          catch: () => new InvalidRequestError({ message: "Could not read the selected provider configuration." }),
        })
        const imported = yield* config.importProviders(providers).pipe(Effect.mapError(() =>
          new InvalidRequestError({ message: "Could not save the selected providers." }),
        ))
        return { imported, skipped: [...new Set(payload.ids)].filter((id) => !imported.includes(id)) }
      }))
      .handle("config.trajectoryDirectory", () =>
        Effect.tryPromise({
          try: async () => ({ directory: await ensureTrajectoryDirectory() }),
          catch: () => new ServiceUnavailableError({ message: "Could not prepare the trajectory folder.", service: "trajectory" }),
        }),
      )
      .handle("config.readSettings", ({ params }) => Config.Service.use((config) =>
        config.editSettings?.(params.scope).pipe(Effect.mapError((error) =>
          new InvalidRequestError({ message: error.message }),
        )) ?? Effect.fail(new InvalidRequestError({ message: "Settings editing is unavailable." })),
      ))
      .handle("config.writeSettings", ({ params, payload }) => Config.Service.use((config) =>
        config.editSettings?.(params.scope, payload).pipe(Effect.mapError((error) =>
          error instanceof Config.SettingsConflict ? new ConflictError({ message: error.message }) :
            new InvalidRequestError({ message: error.message }),
        )) ?? Effect.fail(new InvalidRequestError({ message: "Settings editing is unavailable." })),
      ))
      .handle("config.roles", () => Config.Service.use((config) => config.entries().pipe(Effect.map(configuredRoles))))
      .handle("config.auditSettings", () => Config.Service.use((config) =>
        config.auditSettings?.().pipe(Effect.mapError(() =>
          new ServiceUnavailableError({ message: "Could not read the audit settings.", service: "audit" }),
        )) ?? Effect.succeed({ recording: true }),
      ))
      .handle("config.prompts", () => Config.Service.use((config) => config.entries().pipe(
        Effect.map((entries) => {
          const overrides = Config.latest(entries, "prompts") ?? {}
          return Object.entries(SessionSystemPrompt.prompts).map(([id, value]) => ({
            id,
            default: value,
            ...(overrides[id] === undefined ? {} : { override: overrides[id] }),
          }))
        }),
      )))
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
      )
  }),
)
