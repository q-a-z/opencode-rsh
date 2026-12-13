import { Schema } from "effect"
import { Config } from "../config.js"
import { Mcp } from "../mcp.js"

export const Scope = Schema.Literals(["global", "project"])
export type Scope = typeof Scope.Type

export const Section = Schema.Literals(["agents", "context", "project", "extensions", "policies", "audit"])
export type Section = typeof Section.Type

export const fields = {
  agents: ["default_agent", "subagent_depth", "agents"],
  audit: ["audit_model"],
  context: ["compaction", "tool_output", "trajectory_recording"],
  project: ["ignore_external_instructions", "instructions", "references", "commands"],
  extensions: ["lsp", "formatter", "websearch"],
  policies: ["permissions", "agents"],
} as const

export const sections = {
  agents: Schema.Struct({
    default_agent: Config.Info.fields.default_agent,
    subagent_depth: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    /** The built-in overrides and custom definitions of the `agents` config record, kept whole. */
    agents: Config.Info.fields.agents,
  }),
  audit: Schema.Struct({ audit_model: Config.Info.fields.audit_model }),
  context: Schema.Struct({
    compaction: Config.Info.fields.compaction,
    tool_output: Config.Info.fields.tool_output,
    trajectory_recording: Config.Info.fields.trajectory_recording,
  }),
  project: Schema.Struct({
    ignore_external_instructions: Config.Info.fields.ignore_external_instructions,
    instructions: Config.Info.fields.instructions,
    references: Config.Info.fields.references,
    commands: Config.Info.fields.commands,
  }),
  extensions: Schema.Struct({
    lsp: Config.Info.fields.lsp,
    formatter: Config.Info.fields.formatter,
    websearch: Config.Info.fields.websearch,
  }),
  policies: Schema.Struct({
    permissions: Config.Info.fields.permissions,
    agents: Config.Info.fields.agents,
  }),
}

export const McpAction = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/u)),
  config: Schema.NullOr(Mcp.ServerConfig),
})

export const Result = Schema.Struct({ error: Schema.optionalKey(Schema.String) })
