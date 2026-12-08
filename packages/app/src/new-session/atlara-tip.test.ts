import { describe, expect, test } from "bun:test"
import { ATLARA_TIP_DISMISSAL_MS, atlaraTip, atlaraTipUrl } from "./atlara-tip"

const now = Date.UTC(2026, 11, 1)
const local = { id: "atlara", models: { "qwen3.5:4b": {} } }
const cloud = { id: "atlara-cloud", models: { auto: {} } }

describe("Atlara tip on the new-session screen", () => {
  test("no local model: offer the Atlara app", () => {
    expect(atlaraTip({ connected: [], dismissedAt: 0, now })).toBe("app")
    expect(atlaraTip({ connected: [{ id: "atlara", models: {} }, cloud], dismissedAt: 0, now })).toBe("app")
    expect(atlaraTipUrl("app", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(
      "https://cloud.atlara.ai/downloads/Atlara_latest_x64-setup.exe",
    )
    expect(atlaraTipUrl("app", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(
      "https://cloud.atlara.ai/downloads/Atlara_latest_aarch64.pkg",
    )
    expect(atlaraTipUrl("app", "Mozilla/5.0 (X11; Linux x86_64)")).toBe("https://atlara.ai/download")
  })

  test("local models but no cloud key: offer Atlara Cloud", () => {
    expect(atlaraTip({ connected: [local], dismissedAt: 0, now })).toBe("cloud")
    expect(atlaraTipUrl("cloud", "")).toBe("https://cloud.atlara.ai")
  })

  test("both: nothing to offer", () => {
    expect(atlaraTip({ connected: [local, cloud], dismissedAt: 0, now })).toBeUndefined()
  })

  test("dismissed: hidden for a week", () => {
    expect(atlaraTip({ connected: [], dismissedAt: now - 1000, now })).toBeUndefined()
    expect(atlaraTip({ connected: [], dismissedAt: now - ATLARA_TIP_DISMISSAL_MS, now })).toBe("app")
  })
})
