import { Schema } from "effect"

export const SessionComposer = Schema.Struct({
  permission: Schema.optionalKey(Schema.Literals(["default", "plan", "ask", "auto", "full"])),
  ignoreExternalInstructions: Schema.optionalKey(Schema.Boolean),
  sampling: Schema.optionalKey(Schema.Literals(["default", "precise", "balanced", "creative"])),
  samplingProfile: Schema.optionalKey(Schema.NullOr(Schema.Struct({
    temperature: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
    topP: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  }))),
  caveman: Schema.optionalKey(Schema.Boolean),
  leanCode: Schema.optionalKey(Schema.Boolean),
  quietTools: Schema.optionalKey(Schema.Boolean),
  budgetToolOutput: Schema.optionalKey(Schema.Boolean),
  rtk: Schema.optionalKey(Schema.Boolean),
})
