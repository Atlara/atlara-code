import { describe, expect, test } from "bun:test"
import { cacheChip, millis, stepsFromMessages } from "./atlara-cache-chip-state"

const reply = (completed: unknown, read: number, providerID = "atlara-cloud") => ({
  type: "assistant",
  model: { providerID, id: "claude-sonnet" },
  tokens: { input: 2_000, output: 300, reasoning: 0, cache: { read, write: 0 } },
  cost: 0.05,
  time: { created: 0, completed },
})

describe("millis", () => {
  test("numbers, dates and DateTime values", () => {
    expect(millis(5)).toBe(5)
    expect(millis(new Date(7))).toBe(7)
    expect(millis({ _tag: "Utc", epochMillis: 9 })).toBe(9)
    expect(millis("soon")).toBeUndefined()
  })
})

describe("stepsFromMessages", () => {
  test("keeps replies only, with their model and usage", () => {
    const steps = stepsFromMessages([{ type: "user", text: "hi" }, reply(1_000, 180_000), { type: "assistant" }])
    expect(steps).toEqual([
      {
        model: "atlara-cloud/claude-sonnet",
        at: 1_000,
        tokens: { input: 2_000, cache: { read: 180_000, write: 0 } },
        cost: 0.05,
        failed: false,
      },
    ])
  })
})

describe("cacheChip", () => {
  test("warm: a countdown and how much is cached", () => {
    const chip = cacheChip([reply(0, 180_000)], 48_000)!
    expect(chip.warm).toBe(true)
    expect(chip.label).toBe("Cached · 4:12")
    expect(chip.detail).toContain("182K tokens")
    expect(chip.detail).toContain("99%")
    expect(chip.expiresAt).toBe(300_000)
  })

  test("the countdown is hidden while 2:00 or more is left, and still reported so the clock keeps running", () => {
    const at = (now: number) => cacheChip([reply(0, 180_000)], now)!
    expect(at(0)).toMatchObject({ warm: true, hidden: true })
    expect(at(180_000)).toMatchObject({ label: "Cached · 2:00", hidden: true })
    expect(at(180_999)).toMatchObject({ label: "Cached · 2:00", hidden: true })
    expect(at(181_000)).toMatchObject({ label: "Cached · 1:59", hidden: false })
    expect(at(299_000)).toMatchObject({ label: "Cached · 0:01", hidden: false })
  })

  test("expired: switching costs nothing extra now", () => {
    const chip = cacheChip([reply(0, 180_000)], 400_000)!
    expect(chip.warm).toBe(false)
    expect(chip.hidden).toBe(false)
    expect(chip.label).toBe("Cache likely expired · safe to switch")
    expect(chip.headline).toBe("Safe to switch model now")
    expect(chip.detail).toContain("costs nothing extra")
    expect(chip.detail).toContain("estimate")
  })

  test("keep-warm running: counts down to its end and keeps the chip warm past the last reply", () => {
    const chip = cacheChip([reply(0, 180_000)], 400_000, undefined, { until: 900_000, warmUntil: 560_000 })!
    expect(chip.warm).toBe(true)
    expect(chip.hidden).toBe(false)
    expect(chip.label).toBe("Kept warm · 8:20")
    expect(chip.keptUntil).toBe(900_000)
    expect(chip.detail).not.toContain("%")
  })

  test("keep-warm over: the clock of its last refresh still counts", () => {
    const chip = cacheChip([reply(0, 180_000)], 400_000, undefined, { warmUntil: 560_000 })!
    expect(chip.label).toBe("Cached · 2:40")
    expect(chip.hidden).toBe(true)
    expect(chip.keptUntil).toBeUndefined()
    expect(cacheChip([reply(0, 180_000)], 600_000, undefined, { warmUntil: 560_000 })!.warm).toBe(false)
  })

  test("a ttl from the model's settings", () => {
    expect(cacheChip([reply(0, 180_000)], 400_000, "1h")!.warm).toBe(true)
  })

  test("silent for local models, providers that report no cache reads, and empty sessions", () => {
    expect(cacheChip([reply(0, 180_000, "atlara")], 1_000)).toBeUndefined()
    expect(cacheChip([reply(0, 0)], 1_000)).toBeUndefined()
    expect(cacheChip([], 1_000)).toBeUndefined()
  })
})
