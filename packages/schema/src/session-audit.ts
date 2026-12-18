import { Model } from "./model.js"
import { Schema } from "effect"

export const EvidenceKind = Schema.Literals([
  "user", "assistant", "tool-call", "tool-result", "shell", "compaction", "goal", "trajectory", "system",
])

export const Evidence = Schema.Struct({
  id: Schema.String,
  kind: EvidenceKind,
  messageID: Schema.optionalKey(Schema.String),
  callID: Schema.optionalKey(Schema.String),
  label: Schema.String,
  quote: Schema.String,
})

export const Finding = Schema.Struct({
  requirement: Schema.String,
  fact: Schema.String,
  evidence: Schema.Array(Evidence),
})

export const Availability = Schema.Struct({
  enabled: Schema.Boolean,
  reason: Schema.optionalKey(Schema.String),
})

export const Report = Schema.Struct({
  providerID: Schema.String,
  modelID: Schema.String,
  messages: Schema.Number,
  trajectoryCalls: Schema.Number,
  chunks: Schema.Number,
  totalChunks: Schema.Number,
  confirmed: Schema.Array(Finding),
  unverified: Schema.Array(Finding),
  limitations: Schema.Array(Schema.String),
})

export const Status = Schema.Struct({
  ...Availability.fields,
  state: Schema.Literals(["idle", "running", "completed", "failed"]),
  report: Schema.optionalKey(Report),
  error: Schema.optionalKey(Schema.String),
})

export const Settings = Schema.Struct({
  recording: Schema.Boolean,
  model: Schema.optionalKey(Model.Ref),
})
export type Settings = typeof Settings.Type
