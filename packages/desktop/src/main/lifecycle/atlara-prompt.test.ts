import { describe, expect, test } from "bun:test"
import { ASK_AGAIN_AFTER_MS, shouldAskForAtlara } from "./atlara-prompt"

describe("Atlara start prompt", () => {
  const now = Date.UTC(2026, 11, 1)
  test("asks the first time", () => expect(shouldAskForAtlara(undefined, now)).toBe(true))
  test("not again within a week of continuing without Atlara", () =>
    expect(shouldAskForAtlara(now - 60_000, now)).toBe(false))
  test("again after a week", () => expect(shouldAskForAtlara(now - ASK_AGAIN_AFTER_MS, now)).toBe(true))
  test("a broken saved value asks", () => expect(shouldAskForAtlara(Number.NaN, now)).toBe(true))
})
