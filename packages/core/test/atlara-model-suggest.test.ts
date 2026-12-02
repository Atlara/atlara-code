import { describe, expect, test } from "bun:test"
import {
  adviceBody,
  describeSuggestion,
  firstMessage,
  suggestion,
  type Advice,
} from "../src/plugin/atlara-model-suggest"

const advice = (overrides: Partial<Advice> = {}): Advice => ({
  recommended: "deepseek-v4-flash",
  candidates: [
    { model: "deepseek-v4-flash", adequate: true, estimated_cost: { hosted_usd: 0.002 } },
    { model: "kimi-k3.1-pro", adequate: true, estimated_cost: { hosted_usd: 0.02 } },
  ],
  requested: { model: "kimi-k3.1-pro", usable: true, estimated_cost: { hosted_usd: 0.02 } },
  ...overrides,
})

describe("model suggestion", () => {
  test("suggests the advisor's pick when it is good enough and much cheaper", () => {
    expect(suggestion(advice())).toEqual({ model: "deepseek-v4-flash", times: 10 })
  })

  test("stays quiet when the saving is small", () => {
    const close = advice({
      candidates: [{ model: "deepseek-v4-flash", adequate: true, estimated_cost: { hosted_usd: 0.015 } }],
    })
    expect(suggestion(close)).toBeUndefined()
  })

  test("stays quiet when the pick is the chosen model, not good enough, or costs are unknown", () => {
    expect(suggestion(advice({ recommended: "kimi-k3.1-pro" }))).toBeUndefined()
    expect(
      suggestion(advice({ candidates: [{ model: "deepseek-v4-flash", adequate: false, estimated_cost: { hosted_usd: 0.001 } }] })),
    ).toBeUndefined()
    expect(suggestion(advice({ requested: { model: "kimi-k3.1-pro", usable: true, estimated_cost: {} } }))).toBeUndefined()
    expect(suggestion(advice({ requested: { model: "kimi-k3.1-pro", usable: false } }))).toBeUndefined()
    expect(suggestion(advice({ recommended: undefined }))).toBeUndefined()
  })

  test("uses the network price when a model has no hosted route", () => {
    const network = advice({
      candidates: [{ model: "deepseek-v4-flash", adequate: true, estimated_cost: { network_usd: 0.004 } }],
    })
    expect(suggestion(network)).toEqual({ model: "deepseek-v4-flash", times: 5 })
  })

  test("only the start of a session is judged", () => {
    const user = (text: string) => ({ type: "user", text })
    expect(firstMessage([user("  Fix the login bug  ")])).toBe("Fix the login bug")
    expect(firstMessage([user("Fix it"), { type: "assistant" }, user("And the tests")])).toBeUndefined()
    expect(firstMessage([])).toBeUndefined()
  })

  test("the advisor sees the message, the chosen model and a tool", () => {
    const body = adviceBody("kimi-k3.1-pro", "x".repeat(50_000))
    expect(body.model).toBe("kimi-k3.1-pro")
    expect(body.messages[0].content.length).toBe(20_000)
    expect(body.tools).toHaveLength(1)
  })

  test("the explanation names both models and the saving", () => {
    const text = describeSuggestion("kimi-k3.1-pro", "deepseek-v4-flash", 10.4)
    expect(text).toContain("about 10x less than kimi-k3.1-pro")
    expect(text).toContain("the rest of the session uses deepseek-v4-flash")
    expect(describeSuggestion("a", "b", 2.5)).toContain("about 2.5x less")
    expect(describeSuggestion("a", "b", 3)).toContain("about 3x less")
  })
})
