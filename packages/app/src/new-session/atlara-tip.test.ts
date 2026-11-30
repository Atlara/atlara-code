import { describe, expect, test } from "bun:test"
import { ATLARA_TIP_DISMISSAL_MS, ATLARA_TIP_URL, atlaraTip } from "./atlara-tip"

const now = Date.UTC(2026, 11, 1)
const local = { id: "atlara", models: { "qwen3.5:4b": {} } }
const cloud = { id: "atlara-cloud", models: { auto: {} } }

describe("Atlara tip on the new-session screen", () => {
  test("no local model: offer the Atlara app", () => {
    expect(atlaraTip({ connected: [], dismissedAt: 0, now })).toBe("app")
    expect(atlaraTip({ connected: [{ id: "atlara", models: {} }, cloud], dismissedAt: 0, now })).toBe("app")
    expect(ATLARA_TIP_URL.app).toBe("https://atlara.ai/download")
  })

  test("local models but no cloud key: offer Atlara Cloud", () => {
    expect(atlaraTip({ connected: [local], dismissedAt: 0, now })).toBe("cloud")
    expect(ATLARA_TIP_URL.cloud).toBe("https://cloud.atlara.ai")
  })

  test("both: nothing to offer", () => {
    expect(atlaraTip({ connected: [local, cloud], dismissedAt: 0, now })).toBeUndefined()
  })

  test("dismissed: hidden for a week", () => {
    expect(atlaraTip({ connected: [], dismissedAt: now - 1000, now })).toBeUndefined()
    expect(atlaraTip({ connected: [], dismissedAt: now - ATLARA_TIP_DISMISSAL_MS, now })).toBe("app")
  })
})
