import { describe, expect } from "bun:test"
import { AIError, QuotaExceededError, RateLimitError } from "@opencode/ai/effect"
import { ClaudeAgentError } from "@opencode/core/plugin/provider/claude-agent/language-model/claude-agent-error"
import { AtlaraPlanLimitPlugin } from "@opencode/core/plugin/atlara-plan-limit"
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { Session } from "@opencode/core/session"
import { toSessionError } from "@opencode/core/session/to-session-error"
import type { Plugin } from "@opencode/plugin/effect"
import type { AtlaraPlanLimit } from "@opencode/schema/atlara-plan-limit"
import { Effect, Queue, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { it } from "./lib/effect"
import { host } from "./plugin/host"

const sessionID = Session.ID.make("ses_plan_limit")
const gpt = { providerID: "openai", id: "gpt-5.5" }
const auto = { providerID: "atlara-cloud", id: "auto" }
const priced = (id: string, input: number) => ({
  providerID: "atlara-cloud",
  id,
  limit: { context: 200_000, output: 32_000 },
  cost: [{ input, output: input * 4, cache: { read: 0, write: 0 } }],
})
const messages = [
  { type: "user", text: "Charge yearly plans once a year" },
  {
    type: "assistant",
    model: gpt,
    tokens: { input: 90_000, output: 5_000, reasoning: 0, cache: { read: 5_000, write: 0 } },
    snapshot: { files: ["src/plans.ts", "src/checkout.ts"] },
    content: [
      {
        type: "tool",
        name: "todowrite",
        state: { status: "completed", input: { todos: [{ status: "completed" }, { status: "pending" }] } },
      },
    ],
  },
  { type: "assistant", model: gpt, snapshot: { files: ["src/plans.ts"] }, content: [] },
]

type Handlers = {
  get: (input: { sessionID: string }) => Effect.Effect<AtlaraPlanLimit.State | null>
  choose: (input: { sessionID: string; choice: AtlaraPlanLimit.Choice }) => Effect.Effect<AtlaraPlanLimit.State | null>
  reopen: Handlers["get"]
  back: Handlers["get"]
  syncPreference: (input: AtlaraPlanLimit.ChosenPreference) => Effect.Effect<AtlaraPlanLimit.ChosenPreference>
}

/** Runs the plugin against stubbed domains, on a computer with Atlara Cloud connected and no local model. */
const run = Effect.fnUntraced(function* (
  options: { child?: boolean; broken?: boolean; stored?: Map<string, Schema.Json> } = {},
) {
  const stored = options.stored ?? new Map<string, Schema.Json>()
  const did: string[] = []
  const events = yield* Queue.unbounded<unknown>()
  let handlers: Handlers | undefined
  // SAFETY (all casts below): each stub returns only the fields the plugin reads.
  const session: Partial<Plugin.Context["session"]> = {
    hook: (() => Effect.void) as never,
    get: () =>
      Effect.succeed({
        id: sessionID,
        parentID: options.child ? "ses_parent" : undefined,
        model: gpt,
        location: { directory: "/workspace" },
      }) as never,
    context: () => Effect.succeed(messages) as never,
    switchModel: (input) =>
      Effect.sync(() => void did.push(`model ${input.model.providerID}/${input.model.id}`)) as never,
    synthetic: (input) =>
      (options.broken ? Effect.die("no") : Effect.sync(() => void did.push(input.description ?? ""))) as never,
  }
  yield* AtlaraPlanLimitPlugin.Plugin.effect(
    host({
      session,
      model: { list: () => Effect.succeed({ data: [priced("a", 1), priced("b", 3), priced("c", 9)] }) } as never,
      integration: { connection: { active: () => Effect.succeed({}) } } as never,
      storage: {
        get: (key) => Effect.sync(() => stored.get(key)),
        set: (key, value) => Effect.sync(() => void stored.set(key, value)),
        remove: (key) => Effect.sync(() => void stored.delete(key)),
        scan: (input) =>
          Effect.sync(() => ({
            entries: [...stored].flatMap(([key, value]) => (key.startsWith(input.prefix) ? [{ key, value }] : [])),
          })),
      },
      rpc: {
        register: (_definition: unknown, registered: Handlers) =>
          Effect.sync(() => {
            handlers = registered
            return { dispose: Effect.void, events: { emit: () => Effect.void } }
          }),
      } as never,
      event: { subscribe: () => Stream.fromQueue(events) as never },
    }),
  ).pipe(Effect.provideService(LocationLifecycle.Service, { retain: Effect.void } as never))
  yield* Effect.yieldNow
  const settle = Effect.gen(function* () {
    for (let i = 0; i < 20; i++) yield* Effect.yieldNow
  })
  const emit = (type: string, data: object = {}) =>
    Queue.offer(events, { type, data: { sessionID, ...data } }).pipe(Effect.andThen(settle))
  return {
    did,
    stored,
    settle,
    emit,
    rpc: handlers!,
    get: handlers!.get({ sessionID }),
    limit: (retryAfterMs?: number) =>
      emit("session.execution.failed", { error: { type: "provider.chatgpt-limit", message: "", retryAfterMs } }),
  }
})

describe("a plan that runs out", () => {
  it.effect("asks, with what is done, what is left and what Atlara Cloud would cost", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.limit(3_600_000)
      // 100K tokens at $9 per million, the price above most, is 90 credits.
      expect(yield* plugin.get).toEqual({
        plan: "chatgpt",
        phase: "asking",
        resetsAt: 3_600_000,
        files: 2,
        steps: 1,
        cloud: { credits: 90 },
      })
      expect(plugin.did).toEqual([])
    }),
  )

  it.effect("goes on with Atlara Cloud when chosen, and back to the plan only when asked", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.limit()
      expect(yield* plugin.rpc.choose({ sessionID, choice: "cloud" })).toMatchObject({
        phase: "continued",
        on: "cloud",
      })
      expect(plugin.did).toEqual([
        "model atlara-cloud/auto",
        "ChatGPT has reached its limit. Continuing with Atlara Cloud.",
      ])
      // The run it started, and its own switch, leave the state alone.
      yield* plugin.emit("session.model.selected", { model: auto })
      yield* plugin.emit("session.execution.started")
      expect(yield* plugin.get).toMatchObject({ phase: "continued" })
      expect(yield* plugin.rpc.back({ sessionID })).toBeNull()
      expect(plugin.did.at(-1)).toBe("model openai/gpt-5.5")
      expect(yield* plugin.get).toBeNull()
    }),
  )

  it.effect("waits for the plan, then carries on once", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.limit(600_000)
      expect(yield* plugin.rpc.choose({ sessionID, choice: "wait" })).toMatchObject({ phase: "waiting" })
      yield* TestClock.adjust("9 minutes")
      expect(plugin.did).toEqual([])
      yield* TestClock.adjust("2 minutes")
      yield* plugin.settle
      expect(plugin.did).toEqual(["ChatGPT is back. Carrying on."])
      yield* TestClock.adjust("1 hour")
      expect(plugin.did).toHaveLength(1)
    }),
  )

  it.effect("stops waiting when the developer sends a message or wants another way", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.limit(600_000)
      yield* plugin.rpc.choose({ sessionID, choice: "wait" })
      expect(yield* plugin.rpc.reopen({ sessionID })).toMatchObject({ phase: "asking" })
      yield* plugin.rpc.choose({ sessionID, choice: "wait" })
      yield* plugin.emit("session.inbox.enqueued", { item: { type: "user" } })
      yield* TestClock.adjust("1 hour")
      yield* plugin.settle
      expect(plugin.did).toEqual([])
      expect(yield* plugin.get).toBeNull()
    }),
  )

  it.effect("keeps waiting when a helper wakes the session, but not once a run succeeds", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.limit(600_000)
      yield* plugin.rpc.choose({ sessionID, choice: "wait" })
      yield* plugin.emit("session.inbox.enqueued", { item: { type: "synthetic" } })
      yield* plugin.emit("session.execution.started")
      yield* plugin.limit()
      expect(yield* plugin.get).toMatchObject({ phase: "waiting", resetsAt: 600_000 })
      yield* TestClock.adjust("11 minutes")
      yield* plugin.settle
      expect(plugin.did).toEqual(["ChatGPT is back. Carrying on."])
      yield* TestClock.adjust("1 hour")
      yield* plugin.limit(600_000)
      yield* plugin.rpc.choose({ sessionID, choice: "wait" })
      yield* plugin.emit("session.execution.succeeded")
      expect(yield* plugin.get).toBeNull()
    }),
  )

  it.effect("keeps the latest preference when an older client connects", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.rpc.syncPreference({ preference: "wait", at: 20 })
      expect(yield* plugin.rpc.syncPreference({ preference: "cloud", at: 10 })).toEqual({ preference: "wait", at: 20 })
      expect(yield* plugin.rpc.syncPreference({ preference: "ask", at: 0 })).toEqual({ preference: "wait", at: 20 })
      expect(yield* plugin.rpc.syncPreference({ preference: "ask", at: 30 })).toEqual({ preference: "ask", at: 30 })
    }),
  )

  it.effect("stops waiting when the developer moves the session to another model", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.limit(600_000)
      yield* plugin.rpc.choose({ sessionID, choice: "wait" })
      yield* plugin.emit("session.model.selected", { model: gpt })
      expect(yield* plugin.get).toMatchObject({ phase: "waiting" })
      yield* plugin.emit("session.model.selected", { model: auto })
      yield* TestClock.adjust("1 hour")
      yield* plugin.settle
      expect(plugin.did).toEqual([])
    }),
  )

  it.effect("goes on waiting after a restart", () =>
    Effect.gen(function* () {
      const first = yield* run()
      yield* first.limit(600_000)
      yield* first.rpc.choose({ sessionID, choice: "wait" })
      const second = yield* run({ stored: new Map(first.stored) })
      yield* second.settle
      yield* TestClock.adjust("11 minutes")
      yield* second.settle
      expect(second.did).toEqual(["ChatGPT is back. Carrying on."])
    }),
  )

  it.effect("uses credits without asking only when that is the preference", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.rpc.syncPreference({ preference: "cloud", at: 1 })
      yield* plugin.limit(600_000)
      expect(plugin.did[0]).toBe("model atlara-cloud/auto")
      // No model on this computer: ask, rather than spend credits instead.
      const local = yield* run()
      yield* local.rpc.syncPreference({ preference: "computer", at: 1 })
      yield* local.limit(600_000)
      expect(local.did).toEqual([])
      expect(yield* local.get).toMatchObject({ phase: "asking" })
    }),
  )

  it.effect("asks instead of waiting in a loop when the plan is not back after all", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.rpc.syncPreference({ preference: "wait", at: 1 })
      yield* plugin.limit(60_000)
      yield* TestClock.adjust("2 minutes")
      yield* plugin.settle
      expect(plugin.did).toEqual(["ChatGPT is back. Carrying on."])
      yield* plugin.limit(60_000)
      expect(yield* plugin.get).toMatchObject({ phase: "asking" })
    }),
  )

  it.effect("asks again when the session could not go on", () =>
    Effect.gen(function* () {
      const plugin = yield* run({ broken: true })
      yield* plugin.rpc.syncPreference({ preference: "cloud", at: 1 })
      yield* plugin.limit(600_000)
      expect(yield* plugin.get).toMatchObject({ phase: "asking" })
      yield* plugin.rpc.choose({ sessionID, choice: "wait" })
      yield* TestClock.adjust("11 minutes")
      yield* plugin.settle
      expect(yield* plugin.get).toMatchObject({ phase: "asking" })
    }),
  )

  it.effect("never asks in a helper's session", () =>
    Effect.gen(function* () {
      const plugin = yield* run({ child: true })
      yield* plugin.limit(600_000)
      expect(yield* plugin.get).toBeNull()
    }),
  )
})

describe("plan limit errors", () => {
  it.effect("Claude's limit keeps its type and reset time, and is not retried", () =>
    Effect.sync(() => {
      const next = ClaudeAgentError.make()
      const resetsAt = Math.round(Date.now() / 1000) + 3600
      // SAFETY: only the fields the converter reads.
      next({
        type: "rate_limit_event",
        rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt },
      } as never)
      const error = next({
        type: "result",
        subtype: "success",
        is_error: true,
        api_error_status: 429,
        result: "",
      } as never)
      if (!(error instanceof AIError)) throw new Error("Expected a typed error")
      expect(error.isRetryable).toBe(false)
      const shown = toSessionError(error)
      expect(shown.type).toBe("provider.claude-limit")
      expect(shown.message).toContain("Claude Code subscription limit reached (five hour).")
      expect(Math.abs((shown.retryAfterMs ?? 0) - 3_600_000)).toBeLessThan(2_000)
    }),
  )

  it.effect("a passing rate limit is not the plan's limit", () =>
    Effect.sync(() => {
      const next = ClaudeAgentError.make()
      // SAFETY: only the fields the converter reads.
      next({ type: "assistant", parent_tool_use_id: null, error: "rate_limit" } as never)
      const error = next({ type: "result", subtype: "success", is_error: true, result: "Slow down" } as never)
      expect(toSessionError(error).type).not.toBe("provider.claude-limit")
    }),
  )

  it.effect("ChatGPT's reset time is read from either sign-in's response", () =>
    Effect.sync(() => {
      const body = JSON.stringify({ error: { type: "usage_limit_reached", plan_type: "plus", resets_in_seconds: 90 } })
      const older = toSessionError(new AIError({ reason: new RateLimitError({ message: "Too many requests", body }) }))
      expect(older).toMatchObject({ type: "provider.chatgpt-limit", retryAfterMs: 90_000 })
      const other = JSON.stringify({ error: { type: "usage_limit_reached" } })
      const unrelated = toSessionError(
        new AIError({ reason: new QuotaExceededError({ message: "Limit", body: other }) }),
      )
      expect(unrelated.type).toBe("provider.quota")
    }),
  )
})
