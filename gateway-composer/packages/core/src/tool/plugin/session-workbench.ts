export * as SessionWorkbench from "./session-workbench.js"

import { realpath } from "node:fs/promises"
import path from "node:path"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { CodeMap, CodeMapQuery } from "@opencode/schema/rsh-insights"
import { Shell as ShellSchema } from "@opencode/schema/shell"
import { Global } from "@opencode/util/global"
import { Effect, Schema, Struct } from "effect"
import { Environment } from "../../environment/index.js"
import { FileAccess } from "../../file-access.js"
import { FileMutation } from "../../file-mutation.js"
import { Flag } from "../../flag.js"
import { Git } from "../../git.js"
import { Location } from "../../location.js"
import { Permission } from "../../permission.js"
import { RelativePath } from "../../schema.js"
import { Ripgrep } from "../../ripgrep.js"
import * as CodeMapping from "../../rsh-code-map.js"
import { Session } from "../../session.js"
import { SessionMessage } from "../../session/message.js"
import { Model } from "../../model.js"
import { Shell } from "../../shell.js"
import { Snapshot } from "../../snapshot.js"
import { Input as ShellInput } from "./shell.js"
import { inspect } from "../../rsh-context.js"
import * as SearchLogs from "./search-logs.js"

const SnapshotRange = {
  sessionID: Schema.optionalKey(Session.ID),
  from: Schema.optionalKey(SessionMessage.ID),
  to: Schema.optionalKey(SessionMessage.ID),
}

const Changes = Schema.Union([
  Schema.TaggedStruct("inspect", { ...SnapshotRange, files: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(25))) }),
  Schema.TaggedStruct("restore", { ...SnapshotRange, files: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(25)) }),
])

const Tasks = Schema.Union([
  Schema.TaggedStruct("start", Struct.omit(ShellInput.fields, ["background"])),
  Schema.TaggedStruct("status", { id: ShellSchema.ID }),
  Schema.TaggedStruct("log", { id: ShellSchema.ID, cursor: ShellSchema.OutputInput.fields.cursor }),
  Schema.TaggedStruct("cancel", { id: ShellSchema.ID }),
])

const ContextInput = Schema.Union([
  Schema.TaggedStruct("inspect", {}),
  Schema.TaggedStruct("compact", {}),
])

const failed = (message: string) => new ToolFailure({ message })

export const Plugin = {
  id: "opencode-rsh.tool.session-workbench",
  effect: Effect.fn("SessionWorkbench.Plugin")(function* (ctx: Context) {
    const environment = yield* Environment.Service
    if (!environment.local || ctx.location.workspaceID !== undefined) return
    const global = yield* Global.Service
    const flags = yield* Flag.Service
    const location = yield* Location.Service
    const sessions = yield* Session.Service
    const permissions = yield* Permission.Service
    const snapshot = yield* Snapshot.Service
    const mutations = yield* FileMutation.Service
    const access = yield* FileAccess.Service
    const git = yield* Git.Service
    const shell = yield* Shell.Service
    const models = yield* Model.Service
    const grep = yield* Ripgrep.Service

    yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "search_logs",
        description: "Search the current session’s saved tool output for a literal phrase without running commands. Optionally select a message ID or tool call ID. Available when Turn output budget is enabled.",
        options: { namespace: "opencode.session", permission: "read", codemode: false },
        input: SearchLogs.Input,
        output: Schema.Json,
        execute: (input, call) => SearchLogs.search(sessions, permissions, shell, global.data, input, call).pipe(
          Effect.map((output) => ({ output })),
          Effect.mapError((error) => error instanceof ToolFailure ? error : failed(error.message)),
        ),
      })
      if (!flags.current().session_workbench.enabled) return
      editor.add({
        name: "code_map",
        description: "Map local source files and their static dependencies. Provide a narrow workspace-relative folder and optionally an exact identifier to find definitions and candidate references with line numbers. Supports JavaScript, TypeScript, Rust, Lua and Luau.",
        options: { namespace: "opencode", permission: "read" },
        input: CodeMapQuery,
        output: CodeMap,
        execute: (input, call) => Effect.gen(function* () {
          const listing = yield* CodeMapping.locate(input.scope).pipe(
            Effect.provideService(Location.Service, location),
            Effect.provideService(Ripgrep.Service, grep),
            Effect.provideService(Environment.Service, environment),
          )
          const targets = yield* Effect.forEach(listing.files, (file) => access.resolve({ path: path.join(listing.root, file) }))
          if (targets.length) {
            yield* access.authorizeExternal(targets, call)
            yield* permissions.assert({ action: "read", resources: targets.map((target) => target.resource), ...Permission.invocation(call) })
          }
          return { output: yield* CodeMapping.scan(listing, input.symbol) }
        }).pipe(Effect.mapError((error) => failed(error.message))),
      })

      editor.add({
        name: "changes",
        description: "Inspect Git snapshots from a completed session or child-agent turn. Specify from/to user message IDs to select a range. Select exact files for restore; a conflict leaves all selected files alone. A turn snapshot describes changes observed in its worktree interval.",
        options: { namespace: "opencode.session" },
        input: Changes,
        output: Schema.Json,
        execute: (input, call) => Effect.gen(function* () {
          const requested = input.sessionID ?? call.sessionID
          let owner = yield* sessions.get(requested)
          while (owner.id !== call.sessionID && owner.parentID) owner = yield* sessions.get(owner.parentID)
          if (owner.id !== call.sessionID) return yield* failed("Select this session or one of its subagents.")
          const range = yield* sessions.snapshotRange({ ...input, sessionID: requested, completedOnly: true })
          if (!range?.to || range.unfinished) return yield* failed("No completed Git snapshots for that turn.")
          if (range.location.directory !== location.directory || range.location.workspaceID !== location.workspaceID)
            return yield* failed("Open the working directory in which these snapshots were captured.")
          const repo = yield* git.repo.discover(location.project.directory)
          if (!repo) return yield* failed("Snapshots require a Git working tree.")
          const worktree = yield* Effect.tryPromise(() => realpath(repo.worktree))
          const from = range.from
          const to = range.to
          const changed = yield* snapshot.files({ from, to })
          const changes = new Set<string>(changed)
          if (input.files?.some((file) => !changes.has(file))) return yield* failed("Select paths returned by the snapshot.")
          const requestedPaths = input.files ? [...new Set(input.files)].map((file) => RelativePath.make(file)) : changed.slice(0, 25)
          const paths = yield* Effect.forEach(requestedPaths, (file) => access.resolve({ path: path.join(worktree, file) }))
          // Permissions use the same normalized resource as the regular read and edit tools.
          if (paths.length) {
            yield* access.authorizeExternal(paths, call)
            yield* permissions.assert({
              action: input._tag === "restore" ? "edit" : "read",
              resources: paths.map((target) => target.resource),
              ...Permission.invocation(call),
            })
          }
          const diffs = yield* snapshot.diff({ from, to, paths: requestedPaths, context: 3 })
          if (input._tag === "inspect") return {
            output: { sessionID: requested, total: changed.length, files: diffs.map((entry) => ({ ...entry, patch: entry.patch.slice(0, 6000), truncated: entry.patch.length > 6000 })) },
          }
          if (diffs.length !== requestedPaths.length) return yield* failed("One or more selected file changes are unavailable.")
          return yield* mutations.withLock(paths.map((item) => item.absolute))(Effect.gen(function* () {
            const current = yield* snapshot.capture()
            if (!current) return yield* failed("Could not check the current files.")
            const intervening = new Set(yield* snapshot.files({ from: to, to: current }))
            const conflicts = new Set<string>(requestedPaths.filter((file) => intervening.has(file)))
            for (const [index, target] of paths.entries()) {
              const file = requestedPaths[index]!
              const after = diffs.find((entry) => entry.file === file)
              const stat = yield* target.environment.files.stat(target.absolute).pipe(
                Effect.catchTag("Environment.NotFound", () => Effect.undefined),
              )
              // A new oversized or ignored file may not have been captured by Git.
              if (after?.status === "deleted" && stat) {
                conflicts.add(file)
                continue
              }
              const expected = path.join(worktree, file)
              const existing = stat ? expected : path.dirname(expected)
              const canonical = yield* Effect.tryPromise(() => realpath(existing)).pipe(Effect.orElseSucceed(() => undefined))
              // A missing directory can be recreated by checkout. Existing redirects must never be followed.
              if ((canonical !== undefined && canonical !== existing) || (stat && (stat.type !== "file" || !canonical)))
                conflicts.add(file)
            }
            if (conflicts.size) return { output: { status: "conflict", paths: [...conflicts] } }
            yield* snapshot.restore({ files: new Map(requestedPaths.map((file) => [file, from])) })
            return { output: { status: "restored", paths: requestedPaths } }
          }))
        }).pipe(Effect.mapError((error) => error instanceof ToolFailure ? error : failed(error.message))),
      })

      editor.add({
        name: "tasks",
        description: "Start a command through the standard shell permission checks, returning a shell ID. Check status, read logs by byte cursor, or cancel. Another session in the same project and directory can follow a shared ID. Wait for the shell completion notification unless an immediate status or log is needed.",
        options: { namespace: "opencode.session", codemode: false },
        input: Tasks,
        output: Schema.Json,
        execute: (input, call) => Effect.gen(function* () {
          if (input._tag === "start") {
            if (call.automation) return yield* failed("Start a long-running task from an interactive session.")
            const reply = yield* call.tool.call("shell", {
              ...Struct.omit(input, ["_tag"]), background: true,
            })
            return { output: Schema.decodeUnknownSync(Schema.Json)(reply.output), content: reply.content }
          }
          const info = yield* shell.get(input.id)
          const id = info.metadata.sessionID
          if (typeof id !== "string") return yield* failed("This task has no session owner.")
          const owner = yield* sessions.get(Session.ID.make(id))
          const caller = yield* sessions.get(call.sessionID)
          if (owner.projectID !== caller.projectID || owner.location.directory !== caller.location.directory || owner.location.workspaceID !== caller.location.workspaceID)
            return yield* failed("This task belongs to another workspace.")
          yield* permissions.assert({
            action: "opencode_session_tasks",
            resources: [`${input._tag}:${input.id}`],
            ...Permission.invocation(call),
          })
          if (input._tag === "log") {
            const page = yield* shell.output(input.id, { cursor: input.cursor, limit: 8192 })
            return { output: { ...page, id: input.id, status: info.status } }
          }
          const current = input._tag === "cancel"
            ? (yield* shell.result(yield* shell.stop(input.id, "killed"), { wait: "4 seconds" })).info
            : info
          return {
            output: {
              id: current.id, status: current.status, exit: current.exit ?? null, ...current.time,
              ...(input._tag === "cancel" ? { cancellationRequested: true } : {}),
            },
          }
        }).pipe(Effect.mapError((error) => error instanceof ToolFailure ? error : failed(error.message))),
      })

      editor.add({
        name: "context",
        description: "Inspect the last model's measured context usage and estimated contributions from the current conversation and tools. Compact queues the standard context summary for the current session.",
        options: { namespace: "opencode.session" },
        input: ContextInput,
        output: Schema.Json,
        execute: (input, call) => Effect.gen(function* () {
          if (input._tag === "compact") {
            yield* permissions.assert({
              action: "opencode_session_context", resources: ["compact"], ...Permission.invocation(call),
            })
            const item = yield* sessions.compact({ sessionID: call.sessionID })
            return { output: { status: "queued", inboxID: item.id } }
          }
          const report = yield* inspect(models, call.sessionID)
          return { output: Schema.decodeUnknownSync(Schema.Json)(report) }
        }).pipe(Effect.mapError((error) => failed(error.message))),
      })
    })
  }),
}
