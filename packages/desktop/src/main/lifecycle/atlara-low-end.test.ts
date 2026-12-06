import { describe, expect, test } from "bun:test"
import { isLowEnd } from "./atlara-low-end"

const GIB = 1024 ** 3
const pc = (gib: number, discreteGpu = false) => ({ platform: "win32", arch: "x64", totalMemory: gib * GIB, discreteGpu })

describe("low-end computer", () => {
  test("8 GB without a card is low-end", () => expect(isLowEnd(pc(7.8))).toBe(true))
  test("a 16 GB computer is not", () => expect(isLowEnd(pc(15.7))).toBe(false))
  test("a small computer with a dedicated card is not", () => expect(isLowEnd(pc(8, true))).toBe(false))
  test("a large computer without a card is not", () => expect(isLowEnd(pc(32))).toBe(false))
  test("8 GB Apple silicon is low-end, 16 GB is not", () => {
    expect(isLowEnd({ platform: "darwin", arch: "arm64", totalMemory: 8 * GIB, discreteGpu: false })).toBe(true)
    expect(isLowEnd({ platform: "darwin", arch: "arm64", totalMemory: 16 * GIB, discreteGpu: false })).toBe(false)
  })
})
