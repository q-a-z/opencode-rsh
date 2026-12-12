import { Schema } from "effect"
import { TokenUsage } from "./token-usage.js"

export const ContextItem = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  kind: Schema.Literals([
    "system", "policy", "instructions", "memory", "checkpoint", "messages", "tool history", "tool definitions",
  ]),
  label: Schema.String,
  tokens: Schema.Int,
})
export const ContextEstimate = Schema.Struct({
  categories: Schema.Array(ContextItem),
  largest: Schema.Array(ContextItem),
  media: Schema.Int,
})
export type ContextEstimate = typeof ContextEstimate.Type
export const ContextReport = Schema.Struct({
  model: Schema.NullOr(Schema.String),
  capacity: Schema.NullOr(Schema.Int),
  usage: Schema.NullOr(TokenUsage.Info),
  estimate: Schema.NullOr(ContextEstimate),
})
export type ContextReport = typeof ContextReport.Type

export const TrajectoryEntry = Schema.Struct({
  id: Schema.String,
  messageID: Schema.String,
  kind: Schema.optionalKey(Schema.Literals(["step", "title", "generate", "compaction"])),
  time: Schema.Finite,
  durationMs: Schema.Finite,
  providerID: Schema.String,
  modelID: Schema.String,
  status: Schema.Literals(["completed", "failed", "interrupted"]),
  messages: Schema.Array(Schema.String),
  tools: Schema.Array(Schema.String),
  tokens: TokenUsage.Info,
  context: Schema.optionalKey(ContextEstimate),
})
export type TrajectoryEntry = typeof TrajectoryEntry.Type

const CodeMapHit = Schema.Struct({ name: Schema.String, path: Schema.String, line: Schema.Int })
export const CodeMapQuery = Schema.Struct({
  scope: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1024))),
  symbol: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
})
export const CodeMap = Schema.Struct({
  root: Schema.String,
  files: Schema.Array(Schema.String),
  edges: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String, line: Schema.Int })),
  definitions: Schema.Array(CodeMapHit),
  references: Schema.Array(CodeMapHit),
  truncated: Schema.Boolean,
  skipped: Schema.Int,
  symbol: Schema.String,
  hitsTruncated: Schema.Boolean,
})

export const MemoryKind = Schema.Literals(["fact", "entity", "decision", "preference"])
export const MemoryNode = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  pinned: Schema.Boolean,
  created: Schema.Finite,
  scope: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.NullOr(Schema.String)),
  kind: Schema.optionalKey(MemoryKind),
})
export const MemoryEdge = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  relation: Schema.String,
  computed: Schema.optionalKey(Schema.Boolean),
  // The worker writes this key on every edge (graph-memory/src/main.rs:226), null for a stored relation
  // and a number for a similarity link, so the key is required and the value nullable. Making it optional
  // as well cannot be expressed in the generated Rust client: packages/cli-rs/script/rust/types.ts throws
  // on a field that is both optional and a nullable float rather than emitting a doubly nested Option.
  weight: Schema.NullOr(Schema.Number),
})
export const MemoryGraph = Schema.Struct({
  nodes: Schema.Array(MemoryNode),
  edges: Schema.Array(MemoryEdge),
})
export type MemoryGraph = typeof MemoryGraph.Type

export const MemoryAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("add"), text: Schema.String, kind: Schema.optionalKey(MemoryKind) }),
  Schema.Struct({ type: Schema.Literal("edit"), id: Schema.String, text: Schema.String, kind: Schema.optionalKey(MemoryKind) }),
  Schema.Struct({ type: Schema.Literal("pin"), id: Schema.String, pinned: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("delete"), id: Schema.String }),
  Schema.Struct({ type: Schema.Literal("link"), from: Schema.String, to: Schema.String, relation: Schema.String }),
  Schema.Struct({ type: Schema.Literal("unlink"), from: Schema.String, to: Schema.String, relation: Schema.String }),
])
export type MemoryAction = typeof MemoryAction.Type

export const MemoryModel = Schema.Struct({ providerID: Schema.String, modelID: Schema.String })
export const MemorySettings = Schema.Struct({
  embedding: Schema.Union([
    Schema.Struct({ mode: Schema.Literal("onnx") }),
    Schema.Struct({ mode: Schema.Literal("external"), model: MemoryModel }),
  ]),
  extraction: Schema.Union([
    Schema.Struct({ mode: Schema.Literal("off") }),
    Schema.Struct({ mode: Schema.Literal("session") }),
    Schema.Struct({ mode: Schema.Literal("external"), model: MemoryModel }),
  ]),
  extractionEveryTurns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
  extractionTimeoutSeconds: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 180 })),
  extractionInputChars: Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 32000 })),
  graphDepth: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
  recall: Schema.Boolean,
  recallLimit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
  recallTokens: Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 2000 })),
})
export type MemorySettings = typeof MemorySettings.Type

export const MemoryStatus = Schema.Struct({
  nodes: Schema.Int,
  indexed: Schema.Int,
  queued: Schema.Int,
  failed: Schema.Int,
  lastError: Schema.NullOr(Schema.String),
  indexError: Schema.optionalKey(Schema.String),
})
export type MemoryStatus = typeof MemoryStatus.Type
export const MemorySessionPolicy = Schema.Struct({ read: Schema.Boolean, write: Schema.Boolean })
export type MemorySessionPolicy = typeof MemorySessionPolicy.Type

export const MemoryRecalled = Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))

export const DreamingSettings = Schema.Struct({
  enabled: Schema.Boolean,
  intervalMinutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10080 })),
  model: Schema.optionalKey(Schema.NullOr(Schema.Struct({
    providerID: Schema.Trim.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
    modelID: Schema.Trim.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  }))),
})
export const DreamingState = Schema.Struct({
  settings: DreamingSettings,
  state: Schema.Literals(["idle", "running", "completed", "failed", "cancelled"]),
  nextRun: Schema.Int,
  watermark: Schema.Int,
  pending: Schema.Int,
  error: Schema.NullOr(Schema.String),
})
export const DreamingReview = Schema.Array(Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["merge", "link", "contradiction", "knowledge"]),
  a: Schema.String,
  b: Schema.String,
  origin: Schema.String,
  explanation: Schema.String,
  state: Schema.Literals(["applied", "pending"]),
  left: Schema.NullOr(Schema.String),
  right: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
  knowledgeType: Schema.NullOr(Schema.String),
  knowledge: Schema.NullOr(Schema.String),
}))
export const DreamingAction = Schema.Union([
  Schema.TaggedStruct("configure", { settings: DreamingSettings }),
  Schema.TaggedStruct("start", {}),
  Schema.TaggedStruct("cancel", {}),
  Schema.TaggedStruct("apply", { id: Schema.String, confirmPinned: Schema.optionalKey(Schema.Boolean) }),
  Schema.TaggedStruct("reject", { id: Schema.String }),
  Schema.TaggedStruct("undo", { id: Schema.String }),
])
