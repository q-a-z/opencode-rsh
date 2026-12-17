import type { Status } from "@opencode/schema/session-audit"

export const states = new Map<string, Pick<typeof Status.Type, "state" | "report" | "error">>()
