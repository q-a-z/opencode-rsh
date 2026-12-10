import { Config } from "@opencode/core/config"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const PromptHandler = HttpApiBuilder.group(Api, "server.prompt", (handlers) =>
  handlers.handle("prompt.list", () =>
    Effect.gen(function* () {
      const config = yield* Config.Service
      const overrides = yield* SessionSystemPrompt.readOverrides(config)
      return SessionSystemPrompt.registry.map((entry) => ({
        id: entry.id,
        default: entry.default,
        override: overrides[entry.id] ?? null,
      }))
    }).pipe(Effect.orDie),
  ),
)
