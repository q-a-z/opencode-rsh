import { Config } from "@opencode/schema/config"
import { ConfigShell } from "@opencode/schema/config/shell"
import { Role } from "@opencode/schema/config/agent-role"
import * as SettingsEditor from "@opencode/schema/config/settings-editor"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const ConfigGroup = HttpApiGroup.make("server.config")
  .add(
    HttpApiEndpoint.get("config.provider-import.preview", "/api/experimental/config/provider-import/:source", {
      params: {
        source: Schema.Union([
          Schema.Literal("opencode"),
          Schema.Literal("zcode"),
          Schema.Literal("pi"),
          Schema.Literal("openclaw"),
          Schema.Literal("hermes"),
        ]),
      },
      success: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          baseURL: Schema.String,
          modelCount: Schema.Number,
          exists: Schema.Boolean,
        }),
      ),
    }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.provider-import.preview" })),
  )
  .add(
    HttpApiEndpoint.post("config.provider-import.apply", "/api/experimental/config/provider-import/:source", {
      params: {
        source: Schema.Union([
          Schema.Literal("opencode"),
          Schema.Literal("zcode"),
          Schema.Literal("pi"),
          Schema.Literal("openclaw"),
          Schema.Literal("hermes"),
        ]),
      },
      payload: Schema.Struct({ ids: Schema.Array(Schema.String) }),
      success: Schema.Struct({ imported: Schema.Array(Schema.String), skipped: Schema.Array(Schema.String) }),
    }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.provider-import.apply" })),
  )
  .add(HttpApiEndpoint.get("config.editor.read", "/api/experimental/config/editor/:scope", {
    params: { scope: SettingsEditor.Scope },
    query: LocationQuery,
    success: Schema.Struct({
      sections: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      values: Schema.optionalKey(Schema.Json),
      mcp: Schema.optionalKey(Schema.Json),
      error: Schema.optionalKey(Schema.String),
    }),
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.editor.read" })))
  .add(HttpApiEndpoint.put("config.editor.section", "/api/experimental/config/editor/:scope/section", {
    params: { scope: SettingsEditor.Scope },
    query: LocationQuery,
    payload: Schema.Struct({
      section: SettingsEditor.Section,
      text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100000))),
      values: Schema.optionalKey(Schema.Json),
    }),
    success: SettingsEditor.Result,
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.editor.section" })))
  .add(HttpApiEndpoint.put("config.editor.mcp", "/api/experimental/config/editor/:scope/mcp", {
    params: { scope: SettingsEditor.Scope },
    query: LocationQuery,
    payload: Schema.Struct({ ...SettingsEditor.McpAction.fields, create: Schema.optionalKey(Schema.Boolean) }),
    success: SettingsEditor.Result,
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.editor.mcp" })))
  .add(HttpApiEndpoint.post("config.trajectoryDirectory", "/api/experimental/config/trajectory-directory", {
    success: Schema.Struct({
      directory: Schema.optionalKey(Schema.String),
      error: Schema.optionalKey(Schema.String),
    }),
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.trajectoryDirectory" })))
  .add(HttpApiEndpoint.get("config.roles", "/api/experimental/config/agent-roles", {
    success: Schema.Array(Role),
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.roles" })))
  .add(
    HttpApiEndpoint.get("config.get", "/api/config", {
      query: LocationQuery,
      success: Schema.Array(Config.Entry),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "config.get",
          summary: "Get configuration",
          description:
            "Return configuration documents and discovery sources for the requested location, from lowest to highest priority.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("config.shells", "/api/config/shell", {
      success: Schema.Array(ConfigShell.Option),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "config.shells",
        summary: "List available shells",
        description: "Return shells available to terminal and agent execution.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("config.update", "/api/experimental/config", {
      payload: Config.Patch,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.config.update",
        summary: "Update global configuration",
        description: "Patch supported fields in the highest-precedence global configuration document.",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "config", description: "Location-scoped configuration routes." }))
