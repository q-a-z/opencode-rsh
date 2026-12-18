import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Config } from "@opencode/schema/config"
import { SettingsEditor } from "@opencode/schema/config/settings-editor"
import { Effect, Schema } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"
import { AbsolutePath } from "@opencode/schema/schema"

it.live("returns ordered config entries for the requested directory", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-endpoint-")))
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    const config = path.join(project, "opencode.json")
    yield* Effect.promise(() =>
      Promise.all([fs.mkdir(global, { recursive: true }), fs.mkdir(project, { recursive: true })]),
    )
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        JSON.stringify({
          permissions: [
            { action: "shell", resource: "*", effect: "ask" },
            { action: "shell", resource: "git status", effect: "allow" },
          ],
          mcp: { servers: { docs: { type: "remote", url: "https://example.com/mcp" } } },
        }),
      ),
    )
    const server = yield* startServer(global)
    const url = new URL("/api/config", server.base)
    url.searchParams.set("location[directory]", project)
    const response = yield* Effect.promise(() => fetch(url, { headers: server.headers }))
    const body: unknown = yield* Effect.promise(() => response.json())
    const entries = Schema.decodeUnknownSync(Schema.Array(Config.Entry))(body)

    expect(response.status).toBe(200)
    expect(Array.isArray(entries)).toBe(true)
    const document = entries.find(
      (entry): entry is Config.Document => entry.type === "document" && entry.path === config,
    )
    expect(document?.info.permissions).toEqual([
      { action: "shell", resource: "*", effect: "ask" },
      { action: "shell", resource: "git status", effect: "allow" },
    ])
    expect(document?.path).toBe(AbsolutePath.make(config))
    if (!Array.isArray(body)) throw new Error("Expected a config entry array")
    const raw = body.find((entry) => isRecord(entry) && entry["type"] === "document" && entry["path"] === config)
    if (!isRecord(raw) || !isRecord(raw["info"])) throw new Error("Expected a config document")
    expect(raw["info"]).not.toHaveProperty("default_agent")
    expect(raw["info"]).not.toHaveProperty("model")
    const mcp = raw["info"]["mcp"]
    if (!isRecord(mcp) || !isRecord(mcp["servers"]) || !isRecord(mcp["servers"]["docs"]))
      throw new Error("Expected an MCP server config")
    expect(mcp["servers"]["docs"]).not.toHaveProperty("headers")
    expect(mcp["servers"]["docs"]).not.toHaveProperty("oauth")
  }),
)

it.live("updates the global shell without replacing unrelated JSONC", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-shells-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "model": "provider/model",
  "shell": "bash"
}
`,
      ),
    )
    const server = yield* startServer(global)
    const response = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ shell: "/bin/zsh" }),
      }),
    )

    expect(response.status).toBe(204)
    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain("// keep this comment")
    expect(text).toContain('"model": "provider/model"')
    expect(text).toContain('"shell": "/bin/zsh"')

    const shells = yield* Effect.promise(() =>
      fetch(new URL("/api/config/shell", server.base), { headers: server.headers }),
    )
    expect(shells.status).toBe(200)
    expect(Array.isArray(yield* Effect.promise(() => shells.json()))).toBe(true)
  }),
)

it.live("sets and clears the global mcp_apps flag without replacing unrelated JSONC", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-mcp-apps-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "experimental": { "subagent_depth": 2 }
}
`,
      ),
    )
    const server = yield* startServer(global)
    const patch = (mcp_apps: boolean | null) =>
      Effect.promise(() =>
        fetch(new URL("/api/experimental/config", server.base), {
          method: "PATCH",
          headers: { ...server.headers, "content-type": "application/json" },
          body: JSON.stringify({ experimental: { mcp_apps } }),
        }),
      )

    expect((yield* patch(true)).status).toBe(204)
    expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).toContain("// keep this comment")
    expect((yield* readConfigDoc(server, config))?.info.experimental).toMatchObject({ subagent_depth: 2, mcp_apps: true })

    expect((yield* patch(false)).status).toBe(204)
    expect((yield* readConfigDoc(server, config))?.info.experimental?.mcp_apps).toBe(false)

    expect((yield* patch(null)).status).toBe(204)
    expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).not.toContain("mcp_apps")
    expect((yield* readConfigDoc(server, config))?.info.experimental?.subagent_depth).toBe(2)
  }),
)

it.live("updates and clears the global title agent model without replacing unrelated JSONC", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-title-model-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "model": "provider/model"
}
`,
      ),
    )
    const server = yield* startServer(global)

    const set = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: "anthropic/claude-haiku-5-5" } } }),
      }),
    )
    expect(set.status).toBe(204)

    const updatedText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(updatedText).toContain("// keep this comment")
    expect(updatedText).toContain('"model": "provider/model"')
    expect(updatedText).toContain('"anthropic/claude-haiku-5-5"')

    const afterSetDoc = yield* readConfigDoc(server, config)
    expect(afterSetDoc?.info.agents?.title?.model).toMatchObject({
      providerID: "anthropic",
      model: "claude-haiku-5-5",
    })

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const clearedText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(clearedText).toContain("// keep this comment")
    expect(clearedText).toContain('"model": "provider/model"')
    expect(clearedText).not.toContain('"agents"')

    const afterClearDoc = yield* readConfigDoc(server, config)
    expect(afterClearDoc?.info.agents?.title?.model).toBeUndefined()
  }),
)

it.live("preserves sibling title fields and other agents when clearing agents.title.model", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-title-siblings-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  "agents": {
    "build": { "model": "openai/gpt-5" },
    "title": {
      "model": "anthropic/claude-haiku-5-5",
      "system": "Keep it short"
    }
  }
}
`,
      ),
    )
    const server = yield* startServer(global)

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const doc = yield* readConfigDoc(server, config)
    expect(doc?.info.agents?.title?.model).toBeUndefined()
    expect(doc?.info.agents?.title?.system).toBe("Keep it short")
    expect(doc?.info.agents?.build?.model).toMatchObject({ providerID: "openai", model: "gpt-5" })
  }),
)

it.live("overrides legacy small_model with an empty native title entry when cleared to automatic", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-title-legacy-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  "small_model": "legacy/small"
}
`,
      ),
    )
    const server = yield* startServer(global)

    const before = yield* readConfigDoc(server, config)
    expect(before?.info.agents?.title?.model).toMatchObject({ providerID: "legacy", model: "small" })

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain('"small_model": "legacy/small"')

    const after = yield* readConfigDoc(server, config)
    expect(after?.info.agents?.title?.model).toBeUndefined()
  }),
)

it.live("updates and clears subagent models independently while preserving sibling fields and legacy overrides", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-subagent-model-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "model": "provider/model",
  "agent": {
    "explore": { "model": "legacy/fast" }
  },
  "agents": {
    "reviewer": {
      "mode": "subagent",
      "description": "Review changes"
    }
  }
}
`,
      ),
    )
    const server = yield* startServer(global)

    const setGeneral = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agents: {
            general: { model: "openai/gpt-5#high" },
            reviewer: { model: "anthropic/claude-sonnet-4-6" },
          },
        }),
      }),
    )
    expect(setGeneral.status).toBe(204)

    const afterSet = yield* readConfigDoc(server, config)
    expect(afterSet?.info.agents?.general?.model).toMatchObject({
      providerID: "openai",
      model: "gpt-5",
      variant: "high",
    })
    expect(afterSet?.info.agents?.reviewer?.model).toMatchObject({
      providerID: "anthropic",
      model: "claude-sonnet-4-6",
    })
    expect(afterSet?.info.agents?.reviewer?.description).toBe("Review changes")
    expect(afterSet?.info.agents?.explore?.model).toMatchObject({ providerID: "legacy", model: "fast" })

    const clearExploreAndReviewer = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agents: {
            explore: { model: null },
            reviewer: { model: null },
          },
        }),
      }),
    )
    expect(clearExploreAndReviewer.status).toBe(204)

    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain("// keep this comment")
    expect(text).not.toContain('"legacy/fast"')

    const afterClear = yield* readConfigDoc(server, config)
    expect(afterClear?.info.agents?.explore?.model).toBeUndefined()
    expect(afterClear?.info.agents?.reviewer?.model).toBeUndefined()
    expect(afterClear?.info.agents?.reviewer?.description).toBe("Review changes")
    expect(afterClear?.info.agents?.general?.model).toMatchObject({
      providerID: "openai",
      model: "gpt-5",
      variant: "high",
    })
  }),
)

it.live("preserves V1 agent and mode sibling fields when setting or clearing their model", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-v1-agent-siblings-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  "agent": {
    "reviewer": {
      "mode": "subagent",
      "description": "Strict code reviewer",
      "prompt": "Check edge cases",
      "model": "legacy/old"
    },
    "explore": {
      "prompt": "Stay concise",
      "model": "legacy/fast"
    }
  },
  "mode": {
    "audit": {
      "prompt": "Audit security",
      "model": "legacy/audit"
    }
  }
}
`,
      ),
    )
    const server = yield* startServer(global)

    const patchSet = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agents: {
            reviewer: { model: "anthropic/claude-sonnet-4-6#high" },
            explore: { model: null },
            audit: { model: "openai/gpt-5" },
          },
        }),
      }),
    )
    expect(patchSet.status).toBe(204)

    const afterSet = yield* readConfigDoc(server, config)
    expect(afterSet?.info.agents?.reviewer).toMatchObject({
      mode: "subagent",
      description: "Strict code reviewer",
      system: "Check edge cases",
      model: { providerID: "anthropic", model: "claude-sonnet-4-6", variant: "high" },
    })
    expect(afterSet?.info.agents?.explore?.model).toBeUndefined()
    expect(afterSet?.info.agents?.explore?.system).toBe("Stay concise")
    expect(afterSet?.info.agents?.audit).toMatchObject({
      mode: "primary",
      system: "Audit security",
      model: { providerID: "openai", model: "gpt-5" },
    })

    const afterSetText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    // Edited in place inside the V1 blocks without creating a duplicate native `agents` object.
    expect(afterSetText).not.toContain('"agents"')
    expect(afterSetText).toContain('"variant": "high"')

    const patchClearReviewer = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { reviewer: { model: null } } }),
      }),
    )
    expect(patchClearReviewer.status).toBe(204)

    const afterClear = yield* readConfigDoc(server, config)
    expect(afterClear?.info.agents?.reviewer?.model).toBeUndefined()
    expect(afterClear?.info.agents?.reviewer?.mode).toBe("subagent")
    expect(afterClear?.info.agents?.reviewer?.description).toBe("Strict code reviewer")
    expect(afterClear?.info.agents?.reviewer?.system).toBe("Check edge cases")

    const afterClearText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(afterClearText).not.toContain('"agents"')
    expect(afterClearText).not.toContain('"variant"')
  }),
)

it.live("prunes agents block back to pristine file when a newly set subagent model is cleared", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-subagent-prune-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep comment
  "model": "provider/model"
}
`,
      ),
    )
    const server = yield* startServer(global)

    const set = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { explore: { model: "anthropic/claude-haiku-4-5#low" } } }),
      }),
    )
    expect(set.status).toBe(204)

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { explore: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain("// keep comment")
    expect(text).not.toContain('"agents"')
  }),
)

function readConfigDoc(server: { base: string; headers: Record<string, string> }, configPath: string) {
  return Effect.gen(function* () {
    const response = yield* Effect.promise(() =>
      fetch(new URL("/api/config", server.base), { headers: server.headers }),
    )
    const entries = Schema.decodeUnknownSync(Schema.Array(Config.Entry))(yield* Effect.promise(() => response.json()))
    return entries.find((entry): entry is Config.Document => entry.type === "document" && entry.path === configPath)
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

it.live("lists, updates, and resets RSH prompt overrides without changing bundled Policy", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("rsh-prompts-")))
    const global = path.join(tmp.path, "global")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    const server = yield* startServer(global)
    const list = Effect.fnUntraced(function* () {
      const response = yield* Effect.promise(() =>
        fetch(new URL("/api/experimental/prompt", server.base), { headers: server.headers }),
      )
      expect(response.status).toBe(200)
      return (yield* Effect.promise(() => response.json())) as Array<{ id: string; default: string; override?: string }>
    })
    const update = (system: string | null) => Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ prompts: { system } }),
      }),
    )
    const policy = (yield* list()).find((item) => item.id === "policy")
    expect(policy?.default.length).toBeGreaterThan(0)
    expect((yield* update("Harness override from a test profile")).status).toBe(204)
    expect((yield* list()).find((item) => item.id === "system")?.override).toBe("Harness override from a test profile")
    expect((yield* update(null)).status).toBe(204)
    const restored = yield* list()
    expect(restored.find((item) => item.id === "system")).not.toHaveProperty("override")
    expect(restored.find((item) => item.id === "policy")).toEqual(policy)
  }),
)

it.live("edits normalized settings without replacing unrelated JSONC or accepting a stale revision", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("rsh-config-editor-")))
    const global = path.join(tmp.path, "global")
    const file = path.join(global, "opencode-rsh.jsonc")
    yield* Effect.promise(async () => {
      await fs.mkdir(global)
      await fs.writeFile(file, `{
  // retain this comment
  "username": "kept",
  "permission": { "bash": { "git status": "allow" } },
  "mcp": { "docs": { "type": "remote", "url": "http://127.0.0.1:1/docs", "enabled": false } }
}
`)
    })
    const server = yield* startServer(global)
    const endpoint = new URL("/api/experimental/config/editor/global", server.base)
    const response = yield* Effect.promise(() => fetch(endpoint, { headers: server.headers }))
    expect(response.status).toBe(200)
    const initial = Schema.decodeUnknownSync(SettingsEditor.Snapshot)(yield* Effect.promise(() => response.json()))
    expect(initial.permissions).toEqual([{ action: "shell", resource: "git status", effect: "allow" }])
    expect(initial.mcp.docs?.disabled).toBe(true)
    const write = (edit: SettingsEditor.Edit) => Effect.promise(() => fetch(endpoint, {
      method: "PUT",
      headers: { ...server.headers, "content-type": "application/json" },
      body: JSON.stringify(edit),
    }))
    const result = yield* write({ type: "mcp", name: "docs", revision: initial.revision, config: null })
    expect(result.status, result.ok ? undefined : yield* Effect.promise(() => result.text())).toBe(200)
    const edited = Schema.decodeUnknownSync(SettingsEditor.Snapshot)(yield* Effect.promise(() => result.json()))
    expect(edited.mcp).toEqual({})
    expect((yield* write({ type: "permissions", rules: [], revision: initial.revision })).status).toBe(409)
    const rules = [{ action: "shell", resource: "git status", effect: "deny" }] as const
    const saved = yield* write({ type: "permissions", rules, revision: edited.revision })
    expect(saved.status).toBe(200)
    expect(Schema.decodeUnknownSync(SettingsEditor.Snapshot)(yield* Effect.promise(() => saved.json())).permissions).toEqual(rules)
    const text = yield* Effect.promise(() => fs.readFile(file, "utf8"))
    expect(text).toContain("// retain this comment")
    expect(text).toContain('"username": "kept"')
    expect(text).not.toContain('"permission":')
    expect(text).not.toContain('"docs":')
  }),
)

it.live("keeps project settings separate from global extension settings", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("rsh-project-settings-")))
    const global = path.join(tmp.path, "global")
    const file = path.join(global, "opencode-rsh.jsonc")
    yield* Effect.promise(async () => {
      await fs.mkdir(global)
      await fs.writeFile(file, '{\n  // preserve the user setting\n  "username": "kept"\n}\n')
    })
    const server = yield* startServer(global)
    const endpoint = new URL("/api/experimental/config/editor/global", server.base)
    const initial = yield* Effect.promise(async () => {
      const response = await fetch(endpoint, { headers: server.headers })
      return Schema.decodeUnknownSync(SettingsEditor.Snapshot)(await response.json())
    })
    const write = (value: SettingsEditor.Edit) => Effect.promise(() => fetch(endpoint, {
      method: "PUT",
      headers: { ...server.headers, "content-type": "application/json" },
      body: JSON.stringify(value),
    }))
    expect((yield* write({
      type: "project",
      revision: initial.revision,
      values: { instructions: ["local-guide.md"] },
    })).status).toBe(400)
    const response = yield* write({
      type: "extensions",
      revision: initial.revision,
      values: { lsp: { sample: { disabled: true } }, websearch: false },
    })
    expect(response.status).toBe(200)
    const saved = Schema.decodeUnknownSync(SettingsEditor.Snapshot)(yield* Effect.promise(() => response.json()))
    expect(saved.project).toEqual({})
    expect(saved.extensions).toEqual({ lsp: { sample: { disabled: true } }, websearch: false })
    let snapshot = saved
    for (const disabled of [false, true, false]) {
      const fixture = { command: ["fixture"], extensions: [".rsh-fixture"], disabled }
      const values = {
        lsp: { sample: { disabled: true as const }, custom: { ...fixture, env: { FIXTURE: "1" } } },
        formatter: { custom: fixture },
        websearch: false as const,
      }
      const response = yield* write({ type: "extensions", revision: snapshot.revision, values })
      expect(response.status, response.ok ? undefined : yield* Effect.promise(() => response.text())).toBe(200)
      snapshot = Schema.decodeUnknownSync(SettingsEditor.Snapshot)(yield* Effect.promise(() => response.json()))
      expect(snapshot.extensions).toEqual(values)
      const reloaded = yield* Effect.promise(async () => {
        const response = await fetch(endpoint, { headers: server.headers })
        return Schema.decodeUnknownSync(SettingsEditor.Snapshot)(await response.json())
      })
      expect(reloaded.extensions).toEqual(values)
      const persisted = yield* Effect.promise(() => fs.readFile(file, "utf8"))
      expect(persisted).toContain('"FIXTURE": "1"')
    }
    expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toContain("// preserve the user setting")
  }),
)
