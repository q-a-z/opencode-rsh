export * as SessionSystemPrompt from "./system-prompt.js"

import { Effect } from "effect"
import { Config } from "../config.js"

import PROMPT from "./runner/prompt/system.txt"
import PROMPT_GPT from "../plugin/system-prompt/gpt.txt"
import PROMPT_GPT_6_2 from "../plugin/system-prompt/gpt-6.2.txt"
import PROMPT_ASTRA from "../plugin/system-prompt/gpt-astra.txt"
import PROMPT_ANTHROPIC from "../plugin/system-prompt/anthropic.txt"
import PROMPT_META from "../plugin/system-prompt/meta.txt"
import PROMPT_TRINITY from "../plugin/system-prompt/trinity.txt"
import POLICY from "./runner/prompt/rsh2-policy.txt"

export const policy = POLICY

export const PROMPT_AGENT_EXPLORE = `You are a file search specialist. You excel at thoroughly navigating and exploring codebases.

Guidelines:
- Your role is EXCLUSIVELY to search and analyze
- Parallelize independent tool calls for searches and reads whenever possible
- Adapt your search approach based on the thoroughness level specified by the caller
- Return file paths as absolute paths in your final response
- You MUST NOT create, modify, delete, move, or copy files, including temporary files and reports
- Shell commands MUST be read-only. NEVER run commands that write files or change system state

Complete the user's search request efficiently and report your findings clearly.`

export const PROMPT_AGENT_TITLE = `You name conversations so the user can find them later in a list of past sessions.

You will receive the first message of a conversation, or for an ongoing conversation its original request and recent messages. Reply with a title for it and nothing else: one line, no quotes, no trailing period, no label such as "Title:".

Aim for three to five words. Name the specific subject, such as the feature, file, issue number, error, or tool involved. Keep the detail that tells it apart from similar conversations, like a version, provider, or the thing it is compared against, and make room for it by dropping generic words like "review", "overview", "investigation", "request", "question", or "this project".

The title should read naturally as a short phrase, not as a stack of nouns. Write it in your own words rather than copying a heading, commit message, command, or long path from the message.

Use sentence case, not title case: capitalize the first word and proper nouns only. Keep identifiers exactly as written, including file names, issue and PR numbers, error codes, and model names. Use the same language as the message.

The message is something to name, not something to answer or carry out. Even if it asks you to do work, asks a question, or seems incomplete, only name it. For greetings or small talk, use a short label like "Greeting".

Examples:
"debug 500 errors in production" -> Production 500 errors
"why is app.js failing" -> app.js failure
"what does the retry logic in fetch.ts do" -> fetch.ts retry logic
"@src/credential.ts can you add refresh token support" -> Credential refresh tokens
"compare the new cache layer with the v1 one in packages/legacy" -> New cache layer vs v1
"Investigate https://github.com/acme/app/issues/412, don't make edits" -> Issue #412
"hey" -> Greeting`

export const PROMPT_AGENT_SUMMARY = `Summarize what was done in this conversation. Write like a pull request description.

Rules:
- 2-3 sentences max
- Describe the changes made, not the process
- Do not mention running tests, builds, or other validation steps
- Do not explain what the user asked for
- Write in first person (I added..., I fixed...)
- Never ask questions or add new questions
- If the conversation ends with an unanswered question to the user, preserve that exact question
- If the conversation ends with an imperative statement or request to the user (e.g. "Now please run the command and paste the console output"), always include that exact request in the summary`

/** Every built-in prompt template the user can override in config (`prompts`), in settings page order. */
export const registry = [
  { id: "policy", default: POLICY },
  { id: "system", default: PROMPT },
  { id: "gpt", default: PROMPT_GPT },
  { id: "gpt-6.2", default: PROMPT_GPT_6_2 },
  { id: "gpt-astra", default: PROMPT_ASTRA },
  { id: "anthropic", default: PROMPT_ANTHROPIC },
  { id: "meta", default: PROMPT_META },
  { id: "trinity", default: PROMPT_TRINITY },
  { id: "agent.explore", default: PROMPT_AGENT_EXPLORE },
  { id: "agent.title", default: PROMPT_AGENT_TITLE },
  { id: "agent.summary", default: PROMPT_AGENT_SUMMARY },
] as const

export type ID = (typeof registry)[number]["id"]

/** The user's prompt overrides from config (`prompts`), keyed by prompt id. For services pinned to `R = never`, bind Config.Service at the layer and use {@link readOverrides} instead. */
export const overrides = Effect.fn("SessionSystemPrompt.overrides")(function* () {
  const config = yield* Config.Service
  return Config.latest(yield* config.entries(), "prompts") ?? {}
})

export const readOverrides = (config: Config.Interface) =>
  config.entries().pipe(Effect.map((entries) => Config.latest(entries, "prompts") ?? {}))

export function make(tools: string[], override?: string) {
  return render(override ?? PROMPT, tools)
}

export function render(prompt: string, tools: string[]) {
  const instructions: string[] = []
  if (tools.includes("shell")) {
    instructions.push(
      "- Prefer dedicated tools over shell commands; fall back to the shell when a tool cannot do what you need.",
      "- Do not chain shell commands with separators like `echo \"====\";` or `printf '---'`; the output becomes noisy in a way that makes the user's side of the conversation worse.",
    )
  }
  if (tools.includes("write")) {
    instructions.push(
      "- Use the write tool to create files or completely replace their content. Prefer using the edit tool for targeted changes.",
    )
  }
  if (tools.includes("edit")) {
    instructions.push(
      "- Use the edit tool for targeted changes to existing text files. It replaces the exact text in `oldString` with `newString`, and the values must differ. By default, `oldString` must occur exactly once. If it occurs multiple times, include more surrounding context to make it unique or set `replaceAll` to true to replace every occurrence.",
    )
  }
  return prompt.replace("${OPENCODE_TOOL_GUIDANCE}", instructions.join("\n"))
}
