import { beforeEach, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { CodeModeAgents } from "@opencode/core/codemode/agents"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Environment } from "@opencode/core/environment/index"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Permission } from "@opencode/core/permission"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionSearch } from "@opencode/core/session/search"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { SessionWorkspaceTools } from "@opencode/core/tool/plugin/session-workspace"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { hostEnvironmentLayer } from "./fixture/environment"
import { promptLocationNode } from "./fixture/prompt-location"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const workspaceToolNode = makeLocationNode({
  name: "test/session-workspace-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(SessionWorkspaceTools.Plugin)),
  deps: [Tool.node, Environment.node, Flag.node, Project.node, Session.node, SessionSearch.node, Permission.node],
})

const assertions: Permission.AssertInput[] = []
let deny = false
const permission = permissionLayer({
  assert: (input) =>
    Effect.sync(() => assertions.push(input)).pipe(
      Effect.andThen(
        deny
          ? Effect.fail(
              new Permission.BlockedError({
                rules: [],
                permission: input.action,
                resources: input.resources,
                reason: "Not approved",
              }),
            )
          : Effect.void,
      ),
    ),
})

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
      SessionSearch.node,
      Tool.node,
      workspaceToolNode,
    ]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      LocationServiceMap.node.replace(promptLocationNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
      Environment.node.replace(hostEnvironmentLayer),
      // The tools are gated on the session_workbench flag; these cases drive the registered form of them.
      Flag.node.replace(Flag.testLayer([], { overrides: "session_workbench" })),
      ...toolNodeReplacements(permission),
    ],
  ),
)

// The tool registers into Code Mode under its namespaced effective name, which is how a model reaches it.
// Keeping it direct routes these calls at the same executor the catalog would.
const toolName = "opencode_session_workspace"
const options: Tool.SnapshotOptions = { tools: { direct: new Set([toolName]) } }
const location = Location.Ref.make({ directory: AbsolutePath.make("/workspace-tools") })

const call = (sessionID: Session.ID, id: string, input: Record<string, unknown>) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: toolName, input },
})

beforeEach(() => {
  assertions.length = 0
  deny = false
})

describe("SessionWorkspaceTools", () => {
  it.effect("asks for the workspace action before enumerating projects and sessions", () =>
    Effect.gen(function* () {
      const registry = yield* Tool.Service
      const caller = yield* (yield* Session.Service).create({ location })

      const projects = yield* executeTool(registry, call(caller.id, "call-list-projects", { _tag: "list_projects" }), options)
      const sessions = yield* executeTool(
        registry,
        call(caller.id, "call-list-sessions", { _tag: "list_sessions", projectID: caller.projectID }),
        options,
      )

      expect(projects).toMatchObject({ status: "completed", output: { projects: [{ directory: "/workspace-tools" }] } })
      expect(sessions).toMatchObject({ status: "completed", output: { sessions: [{ id: caller.id }] } })
      expect(assertions).toMatchObject([
        { sessionID: caller.id, action: "opencode_session_workspace", resources: ["list_projects:*"] },
        { sessionID: caller.id, action: "opencode_session_workspace", resources: [`list_sessions:${caller.projectID}`] },
      ])
    }),
  )

  it.effect("returns nothing to an unapproved listing", () =>
    Effect.gen(function* () {
      const registry = yield* Tool.Service
      const caller = yield* (yield* Session.Service).create({ location })
      deny = true

      const projects = yield* executeTool(registry, call(caller.id, "call-denied-projects", { _tag: "list_projects" }), options)
      const sessions = yield* executeTool(registry, call(caller.id, "call-denied-sessions", { _tag: "list_sessions" }), options)

      expect(projects).toEqual({ status: "error", error: { type: "permission.rejected", message: "Not approved" } })
      expect(sessions).toEqual({ status: "error", error: { type: "permission.rejected", message: "Not approved" } })
      expect(assertions.map((assertion) => assertion.resources)).toEqual([["list_projects:*"], ["list_sessions:*"]])
    }),
  )

  it.effect("delivers to another session as that session's input, never as its user", () =>
    Effect.gen(function* () {
      const registry = yield* Tool.Service
      const sessions = yield* Session.Service
      const caller = yield* sessions.create({ location })
      const other = yield* sessions.create({ location })

      const sent = yield* executeTool(
        registry,
        call(caller.id, "call-send", { _tag: "send", sessionID: other.id, text: "Rebuild the index." }),
        options,
      )
      const stored = yield* executeTool(
        registry,
        call(caller.id, "call-store", { _tag: "store", sessionID: other.id, text: "Facts worth keeping." }),
        options,
      )

      expect(sent).toMatchObject({ status: "completed", output: { sessionID: other.id, status: "queued" } })
      expect(stored).toMatchObject({ status: "completed", output: { sessionID: other.id, status: "stored" } })
      const inbox = yield* sessions.inbox(other.id)
      expect(inbox.map((item) => item.type)).toEqual(["synthetic", "synthetic"])
      // The model only sees the body, so the sending session has to be named inside it.
      expect(inbox.map((item) => item.type === "synthetic" && item.payload.text)).toEqual([
        `# Session Message\nSource: ${caller.id}\n\nRebuild the index.`,
        `# Session Data\nSource: ${caller.id}\n\nFacts worth keeping.`,
      ])
      expect(assertions.map((assertion) => assertion.resources)).toEqual([
        [`send:${other.id}`],
        [`store:${other.id}`],
      ])
    }),
  )

  it.effect("refuses to request a run in a closed worker but still stores for it", () =>
    Effect.gen(function* () {
      const registry = yield* Tool.Service
      const sessions = yield* Session.Service
      const caller = yield* sessions.create({ location })
      const worker = yield* sessions.create({ location })
      yield* sessions.setMetadata({
        sessionID: worker.id,
        metadata: CodeModeAgents.closedMetadata(worker.id, undefined),
      })

      const sent = yield* executeTool(
        registry,
        call(caller.id, "call-send-closed", { _tag: "send", sessionID: worker.id, text: "Keep going." }),
        options,
      )
      const stored = yield* executeTool(
        registry,
        call(caller.id, "call-store-closed", { _tag: "store", sessionID: worker.id, text: "For whenever it returns." }),
        options,
      )

      expect(sent).toMatchObject({
        status: "error",
        error: { type: "tool.execution", message: `Session is closed and read-only: ${worker.id}` },
      })
      expect(stored).toMatchObject({ status: "completed", output: { sessionID: worker.id, status: "stored" } })
      expect(yield* sessions.inbox(worker.id)).toHaveLength(1)
    }),
  )
})
