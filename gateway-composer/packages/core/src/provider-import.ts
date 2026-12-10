export * as ProviderImport from "./provider-import.js"

import { parse as parseJsonc } from "jsonc-parser"
import { homedir } from "node:os"
import path from "node:path"
import { isRecord } from "@opencode/util/record"
import type { ProviderPatch } from "@opencode/schema/config"

export const sources = ["opencode", "zcode", "pi", "openclaw", "hermes"] as const
export type Source = (typeof sources)[number]
export type Candidate = { id: string; name: string; baseURL: string; modelCount: number }
type Parsed = { id: string; name: string; baseURL: string; package: string; models: Record<string, unknown> }

const packages = {
  responses: "@opencode/ai/providers/openai-compatible-responses",
  completions: "@opencode/ai/providers/openai-compatible",
  anthropic: "@opencode/ai/providers/anthropic-compatible",
}

const text = async (relative: string) => {
  const file = Bun.file(path.join(homedir(), relative))
  return (await file.exists()) ? file.text() : undefined
}
const string = (value: unknown) => (typeof value === "string" ? value : undefined)
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})
export const mode = (value: unknown) => {
  const input = string(value)?.toLowerCase() ?? ""
  if (input.includes("anthropic")) return packages.anthropic
  if (input.includes("response")) return packages.responses
  if (input.includes("completion") || input.includes("openai-compatible")) return packages.completions
  if (input === "" || input === "auto" || input.includes("openai"))
    return packages.responses
  return undefined
}
const models = (value: unknown) => {
  const entries = Array.isArray(value)
    ? value.filter(isRecord).map((model) => [string(model.id), model] as const)
    : Object.entries(record(value))
  return Object.fromEntries(
    entries.flatMap(([id, raw]) => {
      if (!id) return []
      const model = record(raw)
      const limit = record(model.limit)
      const context = model.contextWindow ?? limit.context
      const output = model.maxTokens ?? limit.output
      const modalities = record(model.modalities)
      const input = model.input ?? modalities.input
      const outputTypes = modalities.output
      const capabilities = {
        ...(typeof model.reasoning === "boolean" ? { reasoning: { supported: model.reasoning } } : {}),
        ...(Array.isArray(input) && input.every((item) => typeof item === "string") ? { input } : {}),
        ...(Array.isArray(outputTypes) && outputTypes.every((item) => typeof item === "string")
          ? { output: outputTypes }
          : {}),
      }
      return [
        [
          id,
          {
            name: string(model.name) ?? id,
            ...(Object.keys(capabilities).length ? { capabilities } : {}),
            ...(typeof context === "number" || typeof output === "number"
              ? {
                  limit: {
                    ...(typeof context === "number" ? { context } : {}),
                    ...(typeof output === "number" ? { output } : {}),
                  },
                }
              : {}),
          },
        ],
      ]
    }),
  )
}
const candidate = (
  id: string,
  value: unknown,
  fields: { url: string; api: string; models: string; options?: string },
): Parsed | undefined => {
  const item = record(value)
  const options = fields.options ? record(item[fields.options]) : item
  const baseURL = string(options[fields.url])
  if (!baseURL || !/^https?:\/\//u.test(baseURL)) return undefined
  if (!URL.canParse(baseURL) && /[?@#]/u.test(baseURL)) return undefined
  if (URL.canParse(baseURL)) {
    const parsedURL = new URL(baseURL)
    if (parsedURL.username || parsedURL.password || parsedURL.search || parsedURL.hash) return undefined
  }
  const packageName = mode(item[fields.api] ?? options[fields.api])
  if (!packageName) return undefined
  return {
    id,
    name: string(item.name) ?? id,
    baseURL,
    package: packageName,
    models: models(item[fields.models]),
  }
}

export async function read(source: Source): Promise<Parsed[]> {
  if (source === "opencode") {
    const raw = (await text(".config/opencode/opencode.jsonc")) ?? (await text(".config/opencode/opencode.json"))
    if (!raw) return []
    const config = record(parseJsonc(raw))
    return Object.entries(record(config.provider)).flatMap(([id, value]) => {
      const item = candidate(id, value, { url: "baseURL", api: "npm", models: "models", options: "options" })
      if (!item) return []
      return [{ ...item, name: string(record(value).name) ?? id }]
    })
  }
  if (source === "pi") {
    const raw = await text(".pi/agent/models.json")
    if (!raw) return []
    return Object.entries(record(record(JSON.parse(raw)).providers)).flatMap(([id, value]) => {
      const item = candidate(id, value, { url: "baseUrl", api: "api", models: "models" })
      return item ? [item] : []
    })
  }
  if (source === "zcode") {
    const raw = await text(".zcode/v2/config.json")
    if (!raw) return []
    return Object.entries(record(record(JSON.parse(raw)).provider)).flatMap(([id, value]) => {
      const item = candidate(id, value, { url: "baseURL", api: "kind", models: "models", options: "options" })
      return item ? [item] : []
    })
  }
  if (source === "openclaw") {
    const raw = await text(".openclaw/openclaw.json")
    const catalog = await text(".openclaw/agents/main/agent/models.json")
    if (!raw && !catalog) return []
    const configured = raw ? record(record(Bun.JSON5.parse(raw)).models) : {}
    const published = catalog ? record(Bun.JSON5.parse(catalog)) : {}
    const saved = record(published.providers)
    const authored = record(configured.providers)
    return [...new Set([...Object.keys(saved), ...Object.keys(authored)])].flatMap((id) => {
      const value = { api: "openai-completions", ...record(saved[id]), ...record(authored[id]) }
      const item = candidate(id, value, { url: "baseUrl", api: "api", models: "models" })
      return item ? [item] : []
    })
  }
  const raw = await text(".hermes/config.yaml")
  if (!raw) return []
  const config = record(Bun.YAML.parse(raw))
  const configured = record(config.providers)
  const single = record(config.model)
  const defaultModel = string(single.default)
  const entries = Object.keys(configured).length
    ? Object.entries(configured)
    : [
        [
          string(single.provider) ?? "hermes",
          {
            name: string(single.provider) ?? "Hermes",
            base_url: single.base_url,
            api_mode: single.api_mode,
            models: defaultModel ? { [defaultModel]: {} } : {},
          },
        ] as const,
      ]
  return entries.flatMap(([id, value]) => {
    const item = candidate(id, value, { url: "base_url", api: "api_mode", models: "models" })
    if (!item) return []
    const provider = record(value)
    const packageName = mode(provider.api_mode ?? record(config.model).api_mode)
    return packageName ? [{ ...item, package: packageName }] : []
  })
}

export async function preview(source: Source): Promise<Candidate[]> {
  return (await read(source)).map((item) => ({
    id: item.id,
    name: item.name,
    baseURL: item.baseURL,
    modelCount: Object.keys(item.models).length,
  }))
}

export async function patches(source: Source, ids: readonly string[]): Promise<Record<string, ProviderPatch>> {
  const selected = new Set(ids)
  return Object.fromEntries(
    (await read(source))
      .filter((item) => selected.has(item.id))
      .map((item) => [
        item.id,
        {
          name: item.name,
          package: item.package,
          settings: { baseURL: item.baseURL },
          models: item.models,
        },
      ]),
  ) as Record<string, ProviderPatch>
}
