import { describe, expect, test } from "bun:test"
import { MARGIN_MS, MAX_MINUTES, PROMPT, clampMinutes, dueAt, kept } from "../src/plugin/atlara-keep-warm"

describe("dueAt", () => {
  test("a ping lands before the cache would expire", () => {
    expect(dueAt(0, 300_000)).toBe(300_000 - MARGIN_MS)
  })
})

describe("kept", () => {
  test("a ping that read the cache kept it", () => {
    expect(kept({ cache: { read: 9_000, write: 40 } })).toBe(true)
  })

  test("a ping that rebuilt the cache did not", () => {
    expect(kept({ cache: { read: 0, write: 9_000 } })).toBe(false)
  })

  test("providers that report no cache usage count as kept", () => {
    expect(kept({ cache: { read: 0, write: 0 } })).toBe(true)
  })
})

describe("clampMinutes", () => {
  test("within 1 and the maximum", () => {
    expect(clampMinutes(15)).toBe(15)
    expect(clampMinutes(0)).toBe(1)
    expect(clampMinutes(10_000)).toBe(MAX_MINUTES)
    expect(clampMinutes(Number.NaN)).toBe(1)
  })
})

test("the keep-alive prompt matches upstream's warming", async () => {
  const source = await Bun.file(new URL("../src/plugin/warming.ts", import.meta.url)).text()
  expect(source).toContain(PROMPT)
})
