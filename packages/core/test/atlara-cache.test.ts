import { describe, expect, test } from "bun:test"
import { DateTime } from "effect"
import type { Model } from "@opencode/schema/model"
import type { SessionMessage } from "@opencode/schema/session-message"
import type { Price, Step } from "@opencode/util/atlara-cache-state"
import {
  describeExpired,
  describeSwitch,
  expiredWorthMentioning,
  priceFrom,
  stepsFrom,
  switchQuestion,
} from "../src/plugin/atlara-cache"

const SONNET = "atlara-cloud/claude-sonnet"
const FLASH = "atlara-cloud/deepseek-v4-flash"
const prices: Record<string, Price> = {
  [SONNET]: { input: 3, cacheRead: 0.3, cacheWrite: 3.75 },
  [FLASH]: { input: 0.3, cacheRead: 0.03 },
}
const priceOf = (key: string) => prices[key]
const lifetimeMs = () => 5 * 60_000

// A long coding session: 200K-token prompts, mostly read from the cache, about 10 credits a turn.
const session = (model = SONNET): Step[] => [
  { model, at: 0, tokens: { input: 200_000, cache: { read: 0, write: 0 } }, cost: 0.6 },
  { model, at: 60_000, tokens: { input: 2_000, cache: { read: 198_000, write: 0 } }, cost: 0.07 },
  { model, at: 120_000, tokens: { input: 2_000, cache: { read: 200_000, write: 0 } }, cost: 0.07 },
]

describe("stepsFrom", () => {
  test("reads finished replies and ignores other messages", () => {
    const at = (ms: number) => DateTime.makeUnsafe(ms)
    const messages = [
      { type: "user", text: "fix it" },
      {
        type: "assistant",
        model: { providerID: "atlara-cloud", id: "claude-sonnet" },
        tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 3, write: 0 } },
        cost: 0.01,
        time: { created: at(1_000), completed: at(5_000) },
      },
      {
        type: "assistant",
        model: { providerID: "atlara-cloud", id: "claude-sonnet" },
        error: { type: "unknown", message: "x" },
        time: { created: at(9_000) },
      },
    ] as unknown as SessionMessage.Info[]
    const steps = stepsFrom(messages)
    expect(steps).toHaveLength(2)
    expect(steps[0]).toMatchObject({ model: SONNET, at: 5_000, cost: 0.01, failed: false })
    expect(steps[1]).toMatchObject({ at: 9_000, failed: true })
  })
})

describe("priceFrom", () => {
  test("base price, and nothing for a free model", () => {
    const model = (cost: unknown[]) => ({ cost }) as unknown as Model.Info
    expect(priceFrom(model([{ input: 3, output: 15, cache: { read: 0.3, write: 3.75 } }]))).toEqual({
      input: 3,
      cacheRead: 0.3,
      cacheWrite: 3.75,
    })
    expect(priceFrom(model([{ input: 0, output: 0, cache: { read: 0, write: 0 } }]))).toBeUndefined()
    expect(priceFrom(model([]))).toBeUndefined()
    expect(priceFrom(undefined)).toBeUndefined()
  })
})

describe("switch question", () => {
  test("asks when a switch drops a warm, costly cache", () => {
    const question = switchQuestion({
      steps: session(),
      turns: 3,
      target: "atlara-cloud/gpt-6",
      now: 150_000,
      lifetimeMs,
      priceOf: (key) => prices[key] ?? { input: 5 },
    })
    expect(question).toEqual({
      from: SONNET,
      to: "atlara-cloud/gpt-6",
      tokens: 202_000,
      credits: 101,
      remainingMs: 270_000,
    })
    expect(describeSwitch(question!)).toContain("about 101 credits")
    expect(describeSwitch(question!)).toContain("4:30")
  })

  test("stays quiet when the cache has expired, the model is the same, or the re-read is cheap", () => {
    const base = { steps: session(), turns: 3, now: 150_000, lifetimeMs, priceOf }
    expect(switchQuestion({ ...base, target: FLASH, now: 500_000 })).toBeUndefined()
    expect(switchQuestion({ ...base, target: SONNET })).toBeUndefined()
    // 202K tokens on the cheap model: 7 credits, under the floor.
    expect(switchQuestion({ ...base, target: FLASH })).toBeUndefined()
    // A free local model.
    expect(switchQuestion({ ...base, target: "atlara/qwen3.5:9b" })).toBeUndefined()
  })
})

describe("expired cache", () => {
  test("mentions an expiry once the cache is cold and the re-read is costly", () => {
    const base = { steps: session(), turns: 3, model: SONNET, lifetimeMs, priceOf }
    expect(expiredWorthMentioning({ ...base, now: 500_000 })).toEqual({ tokens: 202_000, at: 420_000 })
    expect(expiredWorthMentioning({ ...base, now: 200_000 })).toBeUndefined()
    expect(expiredWorthMentioning({ ...base, model: FLASH, now: 500_000 })).toBeUndefined()
    expect(describeExpired("claude-sonnet", "deepseek-v4-flash", 10, 202_000)).toContain("about 10x less")
  })
})
