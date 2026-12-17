import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Message, ToolResultPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/schema/agent"
import { Shell as ShellSchema } from "@opencode/schema/shell"
import { CallID } from "@opencode/schema/tool"
import { Effect, Schema } from "effect"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionSchema } from "@opencode/core/session/schema"
import { Shell } from "@opencode/core/shell"
import { bound } from "@opencode/core/session/turn-output"
import { search } from "@opencode/core/tool/plugin/search-logs"

test("turn budget preserves earlier turns, latest results and user answers without mutating history", () => {
  const tool = (id: string, value: string, name = "shell") => Message.tool(ToolResultPart.make({
    id, name, result: value, resultType: "text",
  }))
  const earlier = tool("prior", "x".repeat(9000))
  const large = tool("current", "🙂".repeat(3000))
  const latest = tool("latest", "test passed")
  const answer = tool("question", "Approve approach A", "question")
  const original = [earlier, Message.user("Run the tests"), large, answer, latest]
  const result = bound(original, 2, 120)
  expect(result[0]).toBe(earlier)
  expect(result[3]).toBe(answer)
  expect(result[4]).toBe(latest)
  expect(JSON.stringify(result[2])).toContain("outside the turn budget")
  expect(JSON.stringify(result[2])).not.toContain("�")
  expect(original[2]).toBe(large)
  expect(bound(original, 4, 120)).toBe(original)
})

test("the turn and tool budgets both include truncation notices", () => {
  const tool = (id: string, name: string) => Message.tool(ToolResultPart.make({
    id, name, result: `${"x".repeat(4_000)} ${id}`, resultType: "text",
  }))
  const messages = [tool("shell-old", "shell"), tool("read-last", "read"), tool("shell-last", "shell")]
  const results = bound(messages, 0, 100, 60).flatMap((message) =>
    message.role === "tool" ? message.content : [],
  )
  const estimated = (text: unknown) =>
    typeof text === "string" && text.length > 0 ? Math.max(1, Math.round(text.length / 4)) : 0
  const tokens = (name?: string) => results
    .filter((result) => name === undefined || result.name === name)
    .reduce((sum, result) => sum + estimated(result.result.value), 0)
  expect(tokens()).toBe(100)
  expect(tokens("shell")).toBe(60)
  expect(tokens("read")).toBe(40)
  expect(results[0]?.result.value).toBe("")
  expect(results[2]?.result.value).toContain("shell-last")
})

test("log search recovers text from the same-session file after its process record is gone", async () => {
  const data = await mkdtemp(path.join(os.tmpdir(), "rsh-log-search-"))
  try {
    const projectID = "test-project"
    const sessionID = Session.ID.make("ses_log_search")
    const messageID = SessionMessage.ID.create()
    const shellID = ShellSchema.ID.create()
    const folder = path.join(data, Shell.DIRECTORY, projectID)
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, `${shellID}.out`), "noise\n".repeat(3400) + "ERR-734 handshake mismatch\n")
    const message = Schema.decodeUnknownSync(SessionMessage.Assistant)({
      id: messageID,
      type: "assistant",
      agent: "build",
      model: { providerID: "test", id: "fixture" },
      content: [{ type: "tool", id: "call_1", name: "shell", state: {
        status: "completed", input: {}, metadata: { logShellID: shellID, logSessionID: sessionID },
        content: [{ type: "text", text: "preview" }],
      }, time: { created: 0 } }],
      time: { created: 0, completed: 0 },
    })
    const session = Schema.decodeUnknownSync(SessionSchema.Info)({
      id: sessionID, projectID, location: { directory: data }, time: { created: 0, updated: 0 },
      cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      metadata: { rshComposer: { budgetToolOutput: true } },
    })
    const result = await Effect.runPromise(search(
      {
        get: () => Effect.succeed(session),
        message: () => Effect.die("A session-wide search does not fetch another message by ID"),
        messages: (input) => {
          expect(input.sessionID).toBe(sessionID)
          return Effect.succeed([message])
        },
      },
      { assert: () => Effect.void },
      {
        get: () => Effect.fail(new Shell.NotFoundError({ id: shellID })),
        byToolCall: () => Effect.succeed(undefined),
        output: () => Effect.die("The process record is no longer available"),
      },
      data,
      { query: "err-734" },
      { sessionID, messageID: SessionMessage.ID.create(), agent: Agent.ID.make("build"), id: CallID.make("search_1") },
    ))
    expect(result.hits).toEqual([
      { messageID, callID: "call_1", tool: "shell", source: "shell log", line: 3401, text: "ERR-734 handshake mismatch" },
    ])
    expect(result.unavailableShellLogs).toBe(0)
  } finally {
    await rm(data, { force: true, recursive: true })
  }
})
