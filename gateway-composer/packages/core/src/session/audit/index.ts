import { aiClient } from "../../effect/app-node-platform.js"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { ai, AI, Message, SystemPart } from "@opencode/ai/effect"
import { Config } from "../../config.js"
import { KV } from "../../kv.js"
import { Model } from "../../model.js"
import { ModelResolver } from "../../model-resolver.js"
import { GoalPlugin } from "../../plugin/goal.js"
import { Plugin } from "../../plugin.js"
import { readTrajectory, trajectoryRecording } from "../../rsh-insights.js"
import { SessionRunnerModel } from "../runner/model.js"
import type { SessionSchema } from "../schema.js"
import { SessionStore } from "../store.js"
import { Report, Finding, Status } from "@opencode/schema/session-audit"
import { Context, Effect, Exit, Layer, Option, Schema } from "effect"
import { collect, pages, verifiedEvidence, type Source } from "./evidence.js"
import PROMPT from "./prompt.txt"

type Status = typeof Status.Type
type Report = typeof Report.Type
type Finding = typeof Finding.Type

const states = new Map<string, Pick<Status, "state" | "report" | "error">>()
const limit = (max: number) => Schema.String.check(Schema.isMaxLength(max))
const Candidate = Schema.Struct({
  requirement: limit(1200),
  fact: limit(2000),
  evidence: Schema.Array(Schema.Struct({ id: limit(16), quote: limit(800) })).check(Schema.isMaxLength(12)),
})
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
  confirmed: Schema.Array(Candidate).check(Schema.isMaxLength(12)),
  unverified: Schema.Array(Candidate).check(Schema.isMaxLength(12)),
  carry: limit(1600),
  limitations: Schema.Array(limit(800)).check(Schema.isMaxLength(15)),
})))

const disabled = "Turn on Record trajectory in Settings → Context → Trajectory to run Audit."
const empty = "No model calls have been recorded for this session yet. Run a turn with trajectory recording enabled first."

// Read the user settings at the manual action boundary. Location watchers can observe
// a settings write later, so a stale cached value must not allow an audit after opt-out.
const settings = Effect.fnUntraced(function* (config: Config.Interface) {
  if (!config.editSettings) return { recording: yield* trajectoryRecording(config), model: undefined }
  const value = yield* config.editSettings("global")
  const decoded = Schema.decodeUnknownOption(Schema.Struct({
    trajectory_recording: Schema.optionalKey(Schema.Boolean),
    audit_model: Schema.optionalKey(Model.Ref),
  }))(value)
  if (Option.isNone(decoded)) return yield* Effect.fail("Could not read the audit settings.")
  return { recording: decoded.value.trajectory_recording !== false, model: decoded.value.audit_model }
})

const status = Effect.fn("SessionAudit.status")(function* (id: SessionSchema.ID): Effect.fn.Return<Status, unknown, Config.Service> {
  const config = yield* Config.Service
  const report = states.get(id) ?? { state: "idle" }
  if (!(yield* settings(config)).recording) return { ...report, enabled: false, reason: disabled }
  const trajectory = yield* Effect.tryPromise(() => readTrajectory(id))
  return trajectory.length ? { ...report, enabled: true } : { ...report, enabled: false, reason: empty }
})

export function forget(id: SessionSchema.ID) {
  states.delete(id)
}

const start = Effect.fn("SessionAudit.start")(function* (session: SessionSchema.Info) {
  const current = yield* status(session.id)
  if (!current.enabled || current.state === "running") return current
  if ([...states.values()].filter((item) => item.state === "running").length >= 4) {
    return { ...current, error: "Four audits are already running. Try again after one finishes." }
  }
  if (states.size >= 24) {
    for (const [id, item] of states) {
      if (item.state !== "running") {
        states.delete(id)
        break
      }
    }
  }
  const running = { state: "running" } as const
  states.set(session.id, running)
  yield* run(session).pipe(
    Effect.timeout("15 minutes"),
    Effect.onExit((exit) => Effect.sync(() => {
      if (states.get(session.id) !== running) return
      states.set(session.id, Exit.isSuccess(exit)
        ? exit.value.chunks > 0
          ? { state: "completed", report: exit.value }
          : { state: "failed", error: "The audit model returned no usable report.", report: exit.value }
        : { state: "failed", error: "Audit could not finish. Check that the selected model is available and try again." })
    })),
    Effect.ignoreCause,
    Effect.forkDetach,
  )
  return { ...running, enabled: true }
})

const run = Effect.fn("SessionAudit.run")(function* (session: SessionSchema.Info) {
  const config = yield* Config.Service
  const store = yield* SessionStore.Service
  const modelCatalog = yield* Model.Service
  const models = yield* SessionRunnerModel.Service
  const resolver = yield* ModelResolver.Service
  const kv = yield* KV.Service
  const global = yield* Global.Service
  const llm = yield* AI.Service
  yield* Plugin.awaitActivation
  const audit = yield* settings(config)
  if (!audit.recording) return yield* Effect.fail("Trajectory recording is off.")
  const custom = audit.model
  const model = custom
    ? yield* resolver.resolve(custom)
    : yield* models.select(session, modelCatalog.available).pipe(
        Effect.flatMap((selected) => resolver.resolveModel(selected.info, selected.variant)),
      )
  if (!model) return yield* Effect.fail("No audit model is available.")
  const [messages, trajectory, goal] = yield* Effect.all([
    store.messagesWithRefs({ sessionID: session.id, order: "asc" }),
    Effect.tryPromise(() => readTrajectory(session.id, true)),
    GoalPlugin.readStored(kv, session.id),
  ])
  const { sources, limitations } = yield* Effect.tryPromise(() => collect(messages, {
    data: global.data, projectID: session.projectID, sessionID: session.id,
  }))
  const messageIDs = new Set<string>(messages.map((message) => message.id))
  const append = (record: Omit<Source, "id">) => sources.push({ ...record, id: String(sources.length + 1) })
  if (goal) append({ kind: "goal", label: "Stored Goal", text: JSON.stringify({ objective: goal.objective, status: goal.status }) })
  for (const { messageID, time, kind, status, modelID, providerID, context } of trajectory.toReversed()) {
    append({
      kind: "trajectory", label: "Trajectory call",
      ...(messageIDs.has(messageID) ? { messageID } : {}),
      text: JSON.stringify({ time, kind, status, providerID, modelID, context: context?.categories }),
    })
  }
  limitations.add("Trajectory may omit older calls after retention or calls made while recording was off.")
  const window = Math.min(model.limit.input || Infinity, model.limit.context || 8_192)
  if (window < 4_096) return yield* Effect.fail("The selected model's context is too small for Audit.")
  const maxTokens = Math.min(model.limit.output || 2_500, Math.floor(window / 4), 2_500)
  const budget = Math.max(512, Math.min(42_000, Math.floor((window - maxTokens - 2_500) * 0.9)))
  const batches = pages(sources, budget)
  const sourceMap = new Map<string, Source>()
  const findings = { confirmed: new Map<string, Finding>(), unverified: new Map<string, Finding>() }
  let carry = ""
  let reviewed = 0
  for (const [index, records] of batches.entries()) {
    for (const record of records) {
      const earlier = sourceMap.get(record.id)
      sourceMap.set(record.id, earlier ? { ...record, text: earlier.text + record.text } : record)
    }
    const request = ai.request({
      model: model.model,
      system: [SystemPart.make(PROMPT)],
      messages: [Message.user(JSON.stringify({ batch: index + 1, total: batches.length, carry, records }))],
      tools: [],
      maxTokens,
    })
    const response = yield* llm.generate(request).pipe(Effect.option)
    const raw = Option.isSome(response) ? Message.text(response.value.message) : ""
    const parsed = decode(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""))
    if (Option.isNone(parsed)) {
      limitations.add(`Batch ${index + 1} of ${batches.length} did not return a readable audit result.`)
      continue
    }
    reviewed++
    const result = parsed.value
    carry = result.carry
    for (const item of result.limitations) limitations.add(item)
    for (const type of ["confirmed", "unverified"] as const) {
      for (const item of result[type]) {
        const evidence = verifiedEvidence(sourceMap, item.evidence)
        const user = evidence.some((entry) => entry.kind === "user")
        const action = evidence.some((entry) => ["tool-result", "shell", "compaction"].includes(entry.kind))
        const category = type === "confirmed" && user && action && evidence.length === item.evidence.length ? "confirmed" : "unverified"
        const key = JSON.stringify([category, item.requirement, item.fact, evidence.map((entry) => entry.id).sort()])
        findings[category].set(key, {
          requirement: item.requirement,
          fact: category !== type ? `Could not independently verify this proposed finding: ${item.fact}` : item.fact,
          evidence,
        })
      }
    }
  }
  return {
    providerID: model.ref.providerID, modelID: model.ref.id, messages: messages.length,
    trajectoryCalls: trajectory.length, chunks: reviewed, totalChunks: batches.length,
    confirmed: [...findings.confirmed.values()], unverified: [...findings.unverified.values()],
    limitations: [...limitations],
  } satisfies Report
})

type Interface = {
  status: (id: SessionSchema.ID) => Effect.Effect<Status, unknown>
  start: (session: SessionSchema.Info) => Effect.Effect<Status, unknown>
}
export class Service extends Context.Service<Service, Interface>()("@opencode/SessionAudit") {}

const layer = Layer.effect(Service, Effect.gen(function* () {
  const services = yield* Effect.context<
    Config.Service | SessionStore.Service | KV.Service | Model.Service | ModelResolver.Service |
    SessionRunnerModel.Service | AI.Service | Global.Service | Plugin.Service
  >()
  return Service.of({
    status: (id) => status(id).pipe(Effect.provideContext(services)),
    start: (session) => start(session).pipe(Effect.provideContext(services)),
  })
}))

export const node = makeLocationNode({
  service: Service, layer,
  deps: [Config.node, SessionStore.node, KV.node, Model.node, ModelResolver.node, SessionRunnerModel.node, Plugin.node, aiClient, Global.node],
})
