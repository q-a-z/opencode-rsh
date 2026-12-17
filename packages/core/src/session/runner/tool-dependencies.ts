import { ToolDefinition, type ToolCall } from "@opencode/ai/effect"
import { isRecord } from "@opencode/util/record"
import { Schema } from "effect"

const field = "__rsh_order"
const description = "Optional call ordering within this response. Give a call a unique key. To wait for other calls, list their earlier keys in after. Omit for independent calls."
const key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const order = Schema.Struct({ key, after: Schema.optionalKey(Schema.Array(key).check(Schema.isMaxLength(32))) })
const decode = Schema.decodeUnknownOption(order)
const property = { ...Schema.toJsonSchemaDocument(order).schema, description }

export function advertise(tool: ToolDefinition): ToolDefinition {
  const input = tool.inputSchema
  if (tool.freeform !== undefined || input.type !== "object" || !isRecord(input.properties) || Object.hasOwn(input.properties, field))
    return tool
  return ToolDefinition.make({
    ...tool,
    inputSchema: {
      ...input,
      properties: {
        ...input.properties,
        [field]: property,
      },
    },
  })
}

export function unpack(call: ToolCall, tool: ToolDefinition | undefined) {
  const properties = tool?.inputSchema.properties
  const definition = isRecord(properties) ? properties[field] : undefined
  if (!isRecord(definition) || definition.description !== description || !isRecord(call.input) || !Object.hasOwn(call.input, field))
    return { call }
  const { [field]: ordering, ...input } = call.input
  if (ordering == null) return { call: { ...call, input } }
  const parsed = decode(ordering)
  if (parsed._tag === "None") return { call, error: "Invalid __rsh_order. Supply a key and an optional list of earlier keys." }
  return { call: { ...call, input }, order: parsed.value }
}
