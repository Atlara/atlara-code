import { describe, expect, test } from "bun:test"
import {
  averageTurnUSD,
  cacheLifetimeMs,
  cacheState,
  credits,
  formatRemaining,
  formatTokens,
  rebuildUSD,
  worthAsking,
  type Price,
  type Step,
} from "./atlara-cache-state"

const SONNET = "atlara-cloud/claude-sonnet"
const prices: Record<string, Price> = { [SONNET]: { input: 3, cacheRead: 0.3, cacheWrite: 3.75 } }
const lifetime = () => 5 * 60_000

const step = (at: number, read: number, input = 2_000, extra: Partial<Step> = {}): Step => ({
  model: SONNET,
  at,
  tokens: { input, cache: { read, write: 0 } },
  ...extra,
})

describe("cacheLifetimeMs", () => {
  test("reads a ttl and falls back to five minutes", () => {
    expect(cacheLifetimeMs("1h")).toBe(3_600_000)
    expect(cacheLifetimeMs("30s")).toBe(30_000)
    expect(cacheLifetimeMs(undefined)).toBe(300_000)
    expect(cacheLifetimeMs("soon")).toBe(300_000)
  })
})

describe("cacheState", () => {
  test("nothing to say before a measured reply", () => {
    expect(cacheState([], 0, lifetime, (m) => prices[m])).toBeUndefined()
    expect(cacheState([{ model: SONNET, at: 1 }], 2, lifetime, (m) => prices[m])).toBeUndefined()
  })

  test("warm until the lifetime after the latest reply, then expired", () => {
    const steps = [step(0, 0, 50_000), step(60_000, 48_000)]
    const warm = cacheState(steps, 100_000, lifetime, (m) => prices[m])!
    expect(warm.warm).toBe(true)
    expect(warm.expiresAt).toBe(360_000)
    expect(warm.promptTokens).toBe(50_000)
    expect(warm.hitRate).toBeCloseTo(0.96)
    expect(cacheState(steps, 360_000, lifetime, (m) => prices[m])!.warm).toBe(false)
  })

  test("a failed reply neither refreshes nor measures the cache", () => {
    const steps = [step(0, 10_000), step(200_000, 0, 999_999, { failed: true })]
    const state = cacheState(steps, 250_000, lifetime, (m) => prices[m])!
    expect(state.expiresAt).toBe(300_000)
    expect(state.promptTokens).toBe(12_000)
  })

  test("savings are cached tokens at the input price less the cache price", () => {
    const state = cacheState([step(0, 1_000_000), step(1, 1_000_000)], 2, lifetime, (m) => prices[m])!
    expect(state.savedUSD).toBeCloseTo(5.4)
  })
})

describe("rebuild and the warning threshold", () => {
  test("rebuild is billed at the cache-write price when there is one", () => {
    expect(rebuildUSD(200_000, { input: 3, cacheWrite: 3.75 })).toBeCloseTo(0.75)
    expect(rebuildUSD(200_000, { input: 3 })).toBeCloseTo(0.6)
    expect(rebuildUSD(200_000, { input: 3, cacheWrite: 0 })).toBeCloseTo(0.6)
  })

  test("asks only when it costs enough credits and well above a normal turn", () => {
    expect(worthAsking(0.6, 0.1)).toBe(true)
    // 20 credits: under the floor however cheap a turn is.
    expect(worthAsking(0.2, 0.01)).toBe(false)
    // An expensive session: 60 credits is its normal turn.
    expect(worthAsking(0.6, 0.5)).toBe(false)
  })

  test("average turn cost", () => {
    expect(averageTurnUSD([step(0, 0, 0, { cost: 0.2 }), step(1, 0, 0, { cost: 0.4 })], 2)).toBeCloseTo(0.3)
    expect(averageTurnUSD([], 0)).toBe(0)
  })
})

describe("formatting", () => {
  test("credits round up", () => {
    expect(credits(0.001)).toBe(1)
    expect(credits(0)).toBe(0)
    expect(credits(0.75)).toBe(75)
  })
  test("time and tokens", () => {
    expect(formatRemaining(252_000)).toBe("4:12")
    expect(formatRemaining(-5)).toBe("0:00")
    expect(formatTokens(182_400)).toBe("182K")
    expect(formatTokens(1_200_000)).toBe("1.2M")
    expect(formatTokens(800)).toBe("800")
  })
})
