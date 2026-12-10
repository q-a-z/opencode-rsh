import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const PromptEntry = Schema.Struct({
  id: Schema.String,
  default: Schema.String,
  override: Schema.NullOr(Schema.String),
})

export const PromptGroup = HttpApiGroup.make("server.prompt").add(
  HttpApiEndpoint.get("prompt.list", "/api/experimental/prompt", {
    query: LocationQuery,
    success: Schema.Array(PromptEntry),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.prompt.list",
        summary: "List system prompts",
        description:
          "Experimental: may change without compatibility guarantees. Return the built-in system prompts with their current overrides from configuration.",
      }),
    ),
)
