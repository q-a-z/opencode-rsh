export * as SettingsEditor from "./settings-editor.js"

import { Schema } from "effect"
import { Info } from "../config.js"
import { ConfigPolicy } from "./policy.js"
import { Mcp } from "../mcp.js"
import { Permission } from "../permission.js"

const Key = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u))
export const Scope = Schema.Literals(["global", "project"])
export type Scope = typeof Scope.Type

export const projectFields = ["ignore_external_instructions", "instructions", "references", "commands"] as const
export const contextFields = ["compaction", "tool_output", "trajectory_recording"] as const
const AgentDefaults = Schema.Struct({
  default_agent: Info.fields.default_agent,
  subagent_depth: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
})
const Context = Schema.Struct({
  compaction: Info.fields.compaction,
  tool_output: Info.fields.tool_output,
  trajectory_recording: Info.fields.trajectory_recording,
})
export const extensionFields = ["lsp", "formatter", "websearch"] as const
const Project = Schema.Struct({
  ignore_external_instructions: Info.fields.ignore_external_instructions,
  instructions: Info.fields.instructions,
  references: Info.fields.references,
  commands: Info.fields.commands,
})
const Extensions = Schema.Struct({
  lsp: Info.fields.lsp,
  formatter: Info.fields.formatter,
  websearch: Info.fields.websearch,
})

export const Values = Schema.Record(Schema.String, Schema.Json)

export const Snapshot = Schema.Struct({
  revision: Schema.String,
  mcp: Schema.Record(Schema.String, Mcp.ServerConfig),
  permissions: Permission.Ruleset,
  agents: Schema.Record(Schema.String, Permission.Ruleset),
  policies: Schema.Array(ConfigPolicy.Info),
  project: Values,
  context: Values,
  agentDefaults: AgentDefaults,
  extensions: Values,
})
export type Snapshot = typeof Snapshot.Type

export const Edit = Schema.Union([
  Schema.Struct({ type: Schema.Literal("agents"), revision: Schema.String, values: AgentDefaults }),
  Schema.Struct({ type: Schema.Literal("context"), revision: Schema.String, values: Context }),
  Schema.Struct({
    type: Schema.Literal("project"),
    revision: Schema.String,
    values: Project,
  }),
  Schema.Struct({
    type: Schema.Literal("extensions"),
    revision: Schema.String,
    values: Extensions,
  }),
  Schema.Struct({
    type: Schema.Literal("mcp"),
    revision: Schema.String,
    name: Key,
    config: Schema.NullOr(Mcp.ServerConfig),
  }),
  Schema.Struct({
    type: Schema.Literal("permissions"),
    revision: Schema.String,
    agent: Schema.optionalKey(Key),
    rules: Permission.Ruleset,
  }),
  Schema.Struct({
    type: Schema.Literal("policies"),
    revision: Schema.String,
    rules: Schema.Array(ConfigPolicy.Info),
  }),
])
export type Edit = typeof Edit.Type
