import { SettingsEditor } from "@opencode/schema/config/settings-editor"
import { Role } from "@opencode/schema/config/agent-role"
import { ConflictError, InvalidRequestError, ServiceUnavailableError } from "../errors.js"
import { Settings as AuditSettings } from "@opencode/schema/session-audit"
import { Config, ProviderImportCandidate, ProviderImportSource } from "@opencode/schema/config"
import { ConfigShell } from "@opencode/schema/config/shell"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const ConfigGroup = HttpApiGroup.make("server.config")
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
  .add(
    HttpApiEndpoint.get("config.prompts", "/api/experimental/prompt", {
      success: Schema.Array(Schema.Struct({
        id: Schema.String,
        default: Schema.String,
        override: Schema.String.pipe(Schema.optionalKey),
      })),
    }).annotateMerge(OpenApi.annotations({ identifier: "experimental.prompt.list" })),
  )
  .add(
    HttpApiEndpoint.get("config.auditSettings", "/api/experimental/config/audit", {
      success: AuditSettings,
      error: ServiceUnavailableError,
    }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.auditSettings" })),
  )
  .add(HttpApiEndpoint.get("config.roles", "/api/experimental/config/agent-roles", {
    success: Schema.Array(Role),
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.agentRoles" })))
  .add(HttpApiEndpoint.get("config.previewProviderImport", "/api/experimental/config/provider-import/:source", {
    params: { source: ProviderImportSource },
    success: Schema.Array(ProviderImportCandidate),
    error: InvalidRequestError,
  }).annotateMerge(OpenApi.annotations({
    identifier: "experimental.config.previewProviderImport",
    description: "Experimental: may change without compatibility guarantees. List local provider definitions without credentials.",
  })))
  .add(HttpApiEndpoint.post("config.applyProviderImport", "/api/experimental/config/provider-import/:source", {
    params: { source: ProviderImportSource },
    payload: Schema.Struct({ ids: Schema.Array(Schema.String) }),
    success: Schema.Struct({ imported: Schema.Array(Schema.String), skipped: Schema.Array(Schema.String) }),
    error: InvalidRequestError,
  }).annotateMerge(OpenApi.annotations({
    identifier: "experimental.config.applyProviderImport",
    description: "Experimental: may change without compatibility guarantees. Import selected local provider definitions without credentials.",
  })))
  .add(HttpApiEndpoint.post("config.trajectoryDirectory", "/api/experimental/config/trajectory-directory", {
    success: Schema.Struct({ directory: Schema.String }),
    error: ServiceUnavailableError,
  }).annotateMerge(OpenApi.annotations({ identifier: "experimental.config.trajectoryDirectory" })))
  .add(HttpApiEndpoint.get("config.readSettings", "/api/experimental/config/editor/:scope", {
    params: { scope: SettingsEditor.Scope },
    query: LocationQuery,
    success: SettingsEditor.Snapshot,
    error: InvalidRequestError,
  }).annotateMerge(locationQueryOpenApi).annotateMerge(OpenApi.annotations({
    identifier: "experimental.config.readSettings",
    description: "Experimental: may change without compatibility guarantees. Read saved MCP and permission settings from the selected scope.",
  })))
  .add(HttpApiEndpoint.put("config.writeSettings", "/api/experimental/config/editor/:scope", {
    params: { scope: SettingsEditor.Scope },
    query: LocationQuery,
    payload: SettingsEditor.Edit,
    success: SettingsEditor.Snapshot,
    error: [InvalidRequestError, ConflictError],
  }).annotateMerge(locationQueryOpenApi).annotateMerge(OpenApi.annotations({
    identifier: "experimental.config.writeSettings",
    description: "Experimental: may change without compatibility guarantees. Edit scoped settings if their file revision still matches.",
  })))
  .annotateMerge(OpenApi.annotations({ title: "config", description: "Location-scoped configuration routes." }))
