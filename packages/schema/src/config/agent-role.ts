import { Schema } from "effect"
import { optional } from "../schema.js"
import { ConfigModel } from "./model.js"

export const RoleID = Schema.Literals(["architect", "developer", "reviewer", "qa", "researcher", "coordinator"])

export const RoleSettings = Schema.Struct({
  disabled: Schema.Boolean.pipe(optional),
  instructions: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(16000)).pipe(optional),
  model: ConfigModel.Short.pipe(optional),
})

export const Role = Schema.Struct({
  id: RoleID,
  name: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  settings: RoleSettings,
})

export type Role = typeof Role.Type
