import type { Context } from "@opencode/plugin/effect/plugin"
import { Global } from "@opencode/util/global"
import { constants } from "node:fs"
import { open } from "node:fs/promises"
import path from "node:path"
import { ToolFailure } from "@opencode/ai/effect"
import { Shell as ShellSchema } from "@opencode/schema/shell"
import { Effect, Schema } from "effect"
import { Environment } from "../../environment/index.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { SessionMessage } from "../../session/message.js"
import * as ComposerOptions from "../../session/composer-options.js"
import { Shell } from "../../shell.js"
import type { Tool } from "../../tool.js"

export const Input = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  messageID: Schema.optionalKey(SessionMessage.ID),
  callID: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
})

const SCAN_BYTES = 16 * 1024 * 1024
const PAGE_BYTES = 64 * 1024
const MAX_HITS = 8
const MAX_MESSAGES = 512

async function archived(root: string, project: string, id: string, limit: number) {
  if (!/^[\w-]+$/.test(project) || !/^sh_[a-zA-Z0-9]+$/.test(id)) return
  const file = await open(path.join(root, Shell.DIRECTORY, project, `${id}.out`),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => undefined)
  if (!file) return
  try {
    const stat = await file.stat()
    if (!stat.isFile()) return
    const buffer = Buffer.alloc(Math.min(limit, stat.size))
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    return { text: buffer.toString("utf8", 0, length), bytes: length, limited: length < stat.size }
  } finally {
    await file.close()
  }
}

export const search = Effect.fnUntraced(function* (
  sessions: Pick<Session.Interface, "get" | "message" | "messages">,
  permissions: Pick<Permission.Interface, "assert">,
  shell: Pick<Shell.Interface, "get" | "byToolCall" | "output">,
  dataDir: string,
  input: typeof Input.Type,
  call: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
) {
  const query = input.query.trim().toLowerCase()
  if (!query) return yield* new ToolFailure({ message: "Enter a literal search term." })
  const session = yield* sessions.get(call.sessionID)
  if (!ComposerOptions.read(session.metadata).budgetToolOutput)
    return yield* new ToolFailure({ message: "Enable Turn output budget in Token Saver to search saved tool logs." })
  yield* permissions.assert({
    action: "read",
    resources: ["session-tool-logs"],
    ...Permission.invocation(call),
  })

  const messages = input.messageID
    ? [yield* sessions.message({ sessionID: call.sessionID, messageID: input.messageID })]
    : yield* sessions.messages({ sessionID: call.sessionID, type: "assistant", limit: MAX_MESSAGES + 1, order: "desc" })
  type Hit = { messageID: string; callID: string; tool: string; source: "shell log" | "session output"; line: number; text: string }
  const hits: Hit[] = []
  let remaining = SCAN_BYTES
  let limited = messages.length > MAX_MESSAGES
  let unavailableShellLogs = 0
  for (const message of messages.slice(0, MAX_MESSAGES)) {
    if (message?.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool" || part.name.endsWith("search_logs") || (input.callID && part.id !== input.callID)) continue
      const state = part.state
      if (state.status !== "completed" && state.status !== "error") continue
      let line = 0
      const match = (text: string, source: Hit["source"]) => {
        line++
        const index = text.toLowerCase().indexOf(query)
        if (index >= 0 && hits.length < MAX_HITS) {
          const from = Math.max(0, index - Math.min(100, 320 - query.length))
          hits.push({ messageID: message.id, callID: part.id, tool: part.name, source, line,
            text: (from > 0 ? "…" : "") + text.slice(from, from + 320) })
        }
      }
      const shellID = state.metadata?.logShellID
      let readFullLog = false
      if (part.name === "shell") {
        const info = Schema.is(ShellSchema.ID)(shellID)
          ? yield* shell.get(shellID).pipe(Effect.orElseSucceed(() => undefined))
          : yield* shell.byToolCall({ sessionID: call.sessionID, assistantMessageID: message.id, callID: part.id })
        if (info?.metadata.sessionID === call.sessionID) {
          let cursor = 0
          let carry = ""
          while (remaining > 0 && hits.length < MAX_HITS) {
            const page = yield* shell.output(info.id, { cursor, limit: Math.min(PAGE_BYTES, remaining) })
              .pipe(Effect.orElseSucceed(() => undefined))
            if (!page) break
            readFullLog = true
            remaining -= Math.max(0, page.cursor - cursor)
            const lines = (carry + page.output).split("\n")
            carry = lines.pop() ?? ""
            for (const text of lines) match(text, "shell log")
            if (page.cursor >= page.size || page.cursor <= cursor) {
              if (carry) match(carry, "shell log")
              break
            }
            // Bound memory even for logs with no line breaks. Retain the query overlap.
            if (carry.length > PAGE_BYTES) {
              match(carry, "shell log")
              carry = carry.slice(-Math.max(query.length - 1, 1))
              line--
            }
            cursor = page.cursor
          }
        }
        if (!readFullLog && typeof shellID === "string" && state.metadata?.logSessionID === call.sessionID && remaining > 0) {
          const saved = yield* Effect.tryPromise(() => archived(dataDir, session.projectID, shellID, remaining))
            .pipe(Effect.orElseSucceed(() => undefined))
          if (saved) {
            readFullLog = true
            remaining -= saved.bytes
            limited ||= saved.limited
            for (const text of saved.text.split("\n")) match(text, "shell log")
          }
        }
        if (!readFullLog) unavailableShellLogs++
      }
      if (!readFullLog) {
        line = 0
        const texts = (state.content ?? []).flatMap((item) => item.type === "text" ? [item.text] : [])
        if (state.status === "error") texts.unshift(JSON.stringify(state.error))
        for (const text of texts) {
          if (remaining <= 0 || hits.length >= MAX_HITS) break
          const bytes = Buffer.from(text)
          const length = Math.min(remaining, bytes.length)
          if (length < bytes.length) limited = true
          remaining -= length
          for (const row of bytes.toString("utf8", 0, length).split("\n")) match(row, "session output")
        }
      }
      if (remaining <= 0 || hits.length >= MAX_HITS)
        return { hits, limited: true, unavailableShellLogs }
    }
  }
  return { hits, limited, unavailableShellLogs }
})

export const Plugin = {
  id: "opencode.tool.search-logs",
  effect: Effect.fn("SearchLogs.Plugin")(function* (ctx: Context) {
    const environment = yield* Environment.Service
    if (!environment.local || ctx.location.workspaceID !== undefined) return
    const sessions = yield* Session.Service
    const permissions = yield* Permission.Service
    const shell = yield* Shell.Service
    const global = yield* Global.Service
    yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "search_logs",
        description: "Search the current session’s saved tool output for a literal phrase without running commands. Optionally select a message ID or tool call ID. Available when Turn output budget is enabled.",
        options: { namespace: "opencode.session", permission: "read", codemode: false },
        input: Input,
        output: Schema.Json,
        execute: (input, call) => search(sessions, permissions, shell, global.data, input, call).pipe(
          Effect.map((output) => ({ output })),
          Effect.mapError((error) => error instanceof ToolFailure ? error : new ToolFailure({ message: error.message })),
        ),
      })
    }).pipe(Effect.orDie)
  }),
}
