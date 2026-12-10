import { Effect } from "effect"
import type { ContextReport } from "@opencode/schema/rsh-insights"
import { Model } from "./model.js"
import { Provider } from "./provider.js"
import { readTrajectory } from "./rsh-insights.js"
import type { Session } from "./session.js"

export const inspect = Effect.fn("RshContext.inspect")(function* (
  models: Pick<Model.Interface, "get">,
  sessionID: Session.ID,
): Effect.fn.Return<ContextReport, Error> {
  const entries = yield* Effect.tryPromise({
    try: () => readTrajectory(sessionID),
    catch: () => new Error("Could not read the recorded model context."),
  })
  const step = entries.find((entry) => (entry.kind ?? "step") === "step" && entry.status === "completed")
  if (!step) return { model: null, capacity: null, usage: null, estimate: null }
  const model = yield* models.get(Provider.ID.make(step.providerID), Model.ID.make(step.modelID))
  return {
    model: `${step.providerID}/${step.modelID}`,
    capacity: model?.limit.context ?? null,
    usage: step.tokens,
    estimate: step.context ?? null,
  }
})
