import { describe, expect, test } from "bun:test"
import { Cause, Effect, Exit } from "effect"
import { failureReason } from "@opencode/core/session/runner/memory"
import { memoryFailure } from "@opencode/core/rsh-memory"

/** The cause `body` failed with; an effect that succeeds has no cause to report. */
const failed = <A, E>(body: Effect.Effect<A, E, never>) =>
  Effect.runSyncExit(body).pipe(
    Exit.match({
      onFailure: (cause) => cause,
      onSuccess: () => Cause.empty,
    }),
  )

/** Same, for a cause only an asynchronous run can produce, such as a timeout. */
const failedAsync = async <A, E>(body: Effect.Effect<A, E>) =>
  (await Effect.runPromiseExit(body)).pipe(
    Exit.match({
      onFailure: (cause) => cause,
      onSuccess: () => Cause.empty,
    }),
  )

describe("memory failure text", () => {
  test("keeps the reason an error carried", () => {
    expect(failureReason(failed(Effect.fail(new Error("Extraction model is unavailable"))))).toBe(
      "Extraction failed: Extraction model is unavailable.",
    )
  })

  test("keeps a defect thrown from the model call", () => {
    expect(failureReason(failed(Effect.die(new Error("429: rate limit exceeded"))))).toContain(
      "429: rate limit exceeded",
    )
  })

  test("names a timeout as a timeout", async () => {
    // Effect already says which operation timed out and after how long, which is the answer here.
    expect(failureReason(await failedAsync(Effect.timeout("1 milli")(Effect.never)))).toContain("timed out")
  })

  test("says interrupted when nothing failed but it stopped", () => {
    expect(failureReason(failed(Effect.interrupt as Effect.Effect<never>))).toBe(
      "Extraction was interrupted before it finished.",
    )
    expect(failureReason(Cause.fail("nope"))).toContain("nope")
    // A stop that also failed on the model reports the failure, not the stop.
    expect(failureReason(Cause.fail(new Error("nope")))).toContain("nope")
  })

  test("falls back when the cause carries nothing readable", () => {
    expect(failureReason(failed(Effect.fail(undefined as never)))).toBe(
      "Extraction failed: the model call reported no reason.",
    )
    expect(memoryFailure({})).toBeUndefined()
    // An error with no message still says what kind it was.
    expect(memoryFailure(new Error("   "))).toBe("Error")
    expect(memoryFailure(new TypeError("   "))).toBe("TypeError")
  })

  test("collapses whitespace and bounds the text", () => {
    const flat = memoryFailure(new Error("line\n  ".repeat(60) + "tail"))!
    expect(flat).not.toContain("\n")
    expect(flat.length).toBeLessThanOrEqual(160)
  })
})
