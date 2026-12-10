import { afterAll, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Credential } from "@opencode/core/credential"
import { Database } from "@opencode/core/database/database"
import { Environment } from "@opencode/core/environment/index"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Integration } from "@opencode/core/integration"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Project } from "@opencode/core/project"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { MemoryTool } from "@opencode/core/tool/plugin/memory"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { hostEnvironmentLayer } from "./fixture/environment"
import { memoryWorker } from "./fixture/memory-worker"
import { location as locationInterface } from "./fixture/location"
import { promptLocationNode } from "./fixture/prompt-location"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity, toolNodeReplacements } from "./lib/tool"

// The store is the Graph Memories worker, which `memoryEnabled` only runs on Apple Silicon; off that platform
// there is nothing to drive, so the cases that reach it skip rather than pass vacuously.
const supported = process.platform === "darwin" && process.arch === "arm64"

const reply = memoryWorker.reply
const requests = memoryWorker.requests

// One worker stub is shared for the whole test process, so leave the path pointing at it.
afterAll(() => {
  process.env.OPENCODE_RSH_MEMORY_BINARY = memoryWorker.binary
})

const directory = AbsolutePath.make("/memory-tools")
const locationLayer = Layer.succeed(
  Location.Service,
  Location.Service.of(locationInterface(Location.Ref.make({ directory }))),
)

const actions: string[] = []
const permission = permissionLayer({ assert: (input) => Effect.sync(() => actions.push(input.action)) })

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      Project.node,
      SessionProjector.node,
      SessionStore.node,
      SessionInbox.node,
      Session.node,
      // `searchMemory` may probe an external embedding provider, so the tool holds that context the same way
      // the session runner hands it to the memory pipeline.
      Provider.node,
      Credential.node,
      Integration.node,
      Tool.node,
    ]),
    [
      Location.node.replace(locationLayer),
      LocationServiceMap.node.replace(promptLocationNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
      Environment.node.replace(hostEnvironmentLayer),
      ...toolNodeReplacements(permission),
    ],
  ),
)

// The tool registers with the `opencode` namespace, which is the name a model calls and the permission
// action a user sees in Settings.
const toolName = "opencode_memory"
const options: Tool.SnapshotOptions = { tools: { direct: new Set([toolName]) } }
const locationRef = Location.Ref.make({ directory })

const call = (sessionID: Session.ID, id: string, input: Record<string, unknown>) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: toolName, input },
})

/** Registers the plugin against the real registry with the worker the `answers` fixture describes. */
const setup = (withWorker = true) =>
  Effect.gen(function* () {
    memoryWorker.clear()
    // `memoryEnabled` only looks for the binary, and registration never spawns it, so pointing the path at a
    // missing file is how a build without the worker is modelled.
    process.env.OPENCODE_RSH_MEMORY_BINARY = withWorker ? memoryWorker.binary : memoryWorker.absent
    const registry = yield* Tool.Service
    yield* registerToolPlugin(MemoryTool.Plugin)
    const session = yield* (yield* Session.Service).create({ location: locationRef })
    return { registry, session }
  })

const graph = (nodes: unknown[], edges: unknown[]) => ({ nodes, edges })
const node = (id: string, text: string, kind?: string) => ({
  id,
  text,
  pinned: false,
  created: 1,
  ...(kind === undefined ? {} : { kind }),
})
const edge = (from: string, to: string, relation: string) => ({ from, to, relation, weight: null })

const readWrite = { read: true, write: true }

/** The scope the store keys this session's memories under; `global` is only for the global project. */
const scopeOf = (session: { projectID: Project.ID }) =>
  session.projectID === Project.ID.global ? "global" : `project:${session.projectID}`

describe("MemoryTool", () => {
  it.effect("keeps the tool out of the catalog where the worker is not installed", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup(false)

      expect((yield* registry.list()).map((tool) => tool.id)).not.toContain(toolName)
    }),
  )

  const driven = supported ? it.effect : it.effect.skip

  driven("offers one memory tool whose catalog entry names every op", () =>
    Effect.gen(function* () {
      const { registry, session } = yield* setup()
      expect((yield* registry.list()).map((tool) => tool.id)).toContain(toolName)
      // Native, not Code Mode only: the model has to see it in its own tool list to think of asking for it.
      expect((yield* toolDefinitions(registry)).map((definition) => definition.name)).toContain(toolName)
      // Read through the native catalog, which is where a model that is not in Code Mode sees it.
      const definition = (yield* registry.snapshot(undefined, options)).definitions.find(
        (tool) => tool.name === toolName,
      )

      expect(definition?.description).toContain("Graph Memories")
      for (const op of ["search", "remember", "link", "forget", "status"]) expect(definition?.description).toContain(op)

      // The input is a closed union of those ops, so anything else is refused before the store is asked.
      expect(yield* executeTool(registry, call(session.id, "call-unknown", { _tag: "wipe" }), options)).toMatchObject({
        status: "error",
      })
      expect(requests()).toEqual([])
    }),
  )

  driven("reads the project's own scope and keeps only the links between the memories it returned", () =>
    Effect.gen(function* () {
      const { registry, session } = yield* setup()
      reply({
        policy: readWrite,
        settings: { graphDepth: 2, recallLimit: 2 },
        search: graph(
          [
            node("mem-1", "the fork ships on the dev channel", "decision"),
            node("mem-2", "rust ui lives under rune"),
            node("mem-3", "an older note", "fact"),
          ],
          [edge("mem-1", "mem-2", "depends on"), edge("mem-2", "mem-9", "mentions")],
        ),
      })

      const result = yield* executeTool(
        registry,
        call(session.id, "call-search", { _tag: "search", text: "where does the rust ui live" }),
        options,
      )

      expect(result).toMatchObject({
        status: "completed",
        output: {
          query: "where does the rust ui live",
          nodes: [
            { id: "mem-1", kind: "decision" },
            // A node the worker stored without a kind reads as a fact rather than losing the key.
            { id: "mem-2", kind: "fact", pinned: false },
          ],
          edges: [{ from: "mem-1", to: "mem-2", relation: "depends on" }],
        },
      })
      expect(result.output.nodes.length).toBe(2)
      // The store's own read/write switches gate this, so a call never raises a permission prompt.
      expect(actions).toEqual([])
      const seen = requests()
      expect(seen.map((request) => request.op)).toEqual(["policy", "settings", "search"])
      const found = seen[2]
      // The onnx embedder needs no provider call, so the search carries its key and the configured depth.
      expect(found.body).toMatchObject({ text: "where does the rust ui live", depth: 2 })
      expect(found.body.key).toMatch(/^onnx:/)
      // Memories are scoped per project, so one project cannot answer another's question. The session's
      // policy switch and the store's settings are global: they belong to the install, not the project.
      expect(found.scope).toBe(scopeOf(session))
      expect(found.scope).not.toBe("global")
    }),
  )

  driven("reports the store's health so an empty graph reads differently from a broken one", () =>
    Effect.gen(function* () {
      const { registry, session } = yield* setup()
      reply({
        policy: readWrite,
        status: {
          nodes: 7,
          indexed: 5,
          queued: 2,
          failed: 1,
          lastError: "Extraction failed: 429: rate limit exceeded.",
        },
      })

      const result = yield* executeTool(registry, call(session.id, "call-status", { _tag: "status" }), options)

      expect(result).toMatchObject({
        status: "completed",
        output: {
          nodes: 7,
          indexed: 5,
          queued: 2,
          failed: 1,
          lastError: "Extraction failed: 429: rate limit exceeded.",
        },
      })
      expect(requests().map((request) => request.op)).toEqual(["policy", "status"])
    }),
  )

  driven("stores one fact and returns the id the worker minted for it", () =>
    Effect.gen(function* () {
      const { registry, session } = yield* setup()
      reply({
        policy: readWrite,
        action: graph([node("mem-9", "release builds skip the desktop app", "decision")], []),
      })

      const result = yield* executeTool(
        registry,
        call(session.id, "call-remember", {
          _tag: "remember",
          text: "release builds skip the desktop app",
          kind: "decision",
        }),
        options,
      )

      expect(result).toMatchObject({ status: "completed", output: { stored: { id: "mem-9", kind: "decision" } } })
      const seen = requests()
      expect(seen.map((request) => request.op)).toEqual(["policy", "action"])
      expect(seen[1].body).toEqual({ type: "add", text: "release builds skip the desktop app", kind: "decision" })
      expect(seen[1].scope).toBe(scopeOf(session))
    }),
  )

  driven("links two memories and forgets one by id", () =>
    Effect.gen(function* () {
      const { registry, session } = yield* setup()
      reply({ policy: readWrite, action: graph([], [edge("mem-1", "mem-2", "supersedes")]) })

      const linked = yield* executeTool(
        registry,
        call(session.id, "call-link", { _tag: "link", from: "mem-1", to: "mem-2", relation: "supersedes" }),
        options,
      )
      const forgotten = yield* executeTool(
        registry,
        call(session.id, "call-forget", { _tag: "forget", id: "mem-3" }),
        options,
      )

      expect(linked).toMatchObject({ status: "completed", output: { linked: true } })
      expect(forgotten).toMatchObject({ status: "completed", output: { forgotten: "mem-3" } })
      expect(
        requests()
          .filter((request) => request.op === "action")
          .map((request) => request.body),
      ).toEqual([
        { type: "link", from: "mem-1", to: "mem-2", relation: "supersedes" },
        { type: "delete", id: "mem-3" },
      ])
    }),
  )

  driven("refuses through the session's Graph Memories policy before touching the store", () =>
    Effect.gen(function* () {
      const { registry, session } = yield* setup()
      reply({ policy: { read: false, write: true }, search: graph([], []), action: graph([], []) })

      const denied = yield* executeTool(
        registry,
        call(session.id, "call-denied", { _tag: "search", text: "anything" }),
        options,
      )
      expect(denied).toMatchObject({
        status: "error",
        error: { message: "Memory read is switched off for this session in Settings > Graph Memories." },
      })
      expect(requests().map((request) => request.op)).toEqual(["policy"])

      reply({ policy: { read: true, write: false }, search: graph([], []), action: graph([], []) })
      const kept = yield* executeTool(
        registry,
        call(session.id, "call-write", { _tag: "remember", text: "a fact the session may not keep" }),
        options,
      )
      expect(kept).toMatchObject({
        status: "error",
        error: { message: "Memory write is switched off for this session in Settings > Graph Memories." },
      })
      // Status is allowed under either switch: it is how the model learns the feature is off.
      expect(requests().filter((request) => request.op === "action")).toEqual([])
    }),
  )
})
