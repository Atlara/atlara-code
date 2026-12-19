import { describe, expect, test } from "bun:test"
import { localStatusLine, remainingLabel } from "./atlara-local-status-text"

describe("localStatusLine", () => {
  test("nothing to show without a local request, or once text arrives", () => {
    expect(localStatusLine(undefined)).toBeUndefined()
    expect(localStatusLine({ active: false })).toBeUndefined()
    expect(localStatusLine({ active: true, phase: "writing" })).toBeUndefined()
  })

  test("says why it waits and what it loads", () => {
    expect(localStatusLine({ active: true, phase: "waiting" })?.text).toContain("busy with another task")
    expect(localStatusLine({ active: true, phase: "loading", model: "granite4.1:3b-q4_K_M" })?.text).toBe(
      "Loading granite4.1:3b into memory…",
    )
  })

  test("reading shows how far, time left, and the first-time hint", () => {
    const line = localStatusLine({ active: true, phase: "reading", read: 4096, total: 7246, cached: 0, readPerSecond: 20 })
    expect(line?.text).toBe("Reading your request: 4,096 of 7,246 (56%), about 3 min left")
    expect(line?.percent).toBe(56)
    expect(line?.hint).toContain("first request")
  })

  test("no first-time hint when the saved prompt was used", () => {
    const line = localStatusLine({ active: true, phase: "reading", read: 7000, total: 7246, cached: 6900 })
    expect(line?.hint).toBeUndefined()
  })
})

describe("remainingLabel", () => {
  test("rounds to plain words", () => {
    expect(remainingLabel(30)).toBe("less than a minute left")
    expect(remainingLabel(70)).toBe("about 1 min left")
    expect(remainingLabel(0)).toBeUndefined()
  })
})
