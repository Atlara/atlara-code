import { describe, expect, test } from "bun:test"
import {
  FIRST_STEP_STALL_MS,
  READING_STALL_MS,
  WRITING_STALL_MS,
  isStalled,
  newWatch,
  observe,
  stallLimitMs,
  stateOf,
  type AgentProgress,
} from "../src/plugin/atlara-local-progress"

const at = (phase: AgentProgress["phase"], updated: number, extra: Partial<AgentProgress> = {}): AgentProgress => ({
  phase,
  updated_ms: updated,
  ...extra,
})

describe("stall limit", () => {
  test("an agent that reports nothing gets no limit", () => {
    const watch = newWatch("ac_1", "http://127.0.0.1:27734", 0)
    expect(stallLimitMs(watch)).toBeUndefined()
    expect(isStalled(watch, 60 * 60_000)).toBe(false)
  })

  test("waiting behind other work never counts", () => {
    const watch = newWatch("ac_1", "o", 0)
    observe(watch, at("waiting", 1), 0)
    expect(isStalled(watch, 60 * 60_000)).toBe(false)
  })

  test("a slow but moving first read (18 Dec: 2,048 tokens per ~100 s) is not stopped", () => {
    const watch = newWatch("ac_1", "o", 0)
    observe(watch, at("loading", 1), 0)
    observe(watch, at("reading", 2), 20_000)
    // No numbers yet: the first batch may take minutes.
    expect(isStalled(watch, 20_000 + FIRST_STEP_STALL_MS - 1)).toBe(false)
    observe(watch, at("reading", 3, { read: 2048, total: 7246 }), 111_000)
    observe(watch, at("reading", 4, { read: 4096, total: 7246 }), 223_000)
    // The next batch may take as long as the slowest so far, and then some.
    expect(isStalled(watch, 223_000 + 110_000)).toBe(false)
    expect(isStalled(watch, 223_000 + 2 * 112_000 + 1)).toBe(true)
  })

  test("the same report again is not progress", () => {
    const watch = newWatch("ac_1", "o", 0)
    observe(watch, at("writing", 5), 0)
    expect(observe(watch, at("writing", 5), 50_000)).toBe(false)
    expect(isStalled(watch, WRITING_STALL_MS + 1)).toBe(true)
  })

  test("reading with numbers uses at least the reading limit", () => {
    const watch = newWatch("ac_1", "o", 0)
    observe(watch, at("reading", 1, { read: 100, total: 500 }), 1_000)
    observe(watch, at("reading", 2, { read: 300, total: 500 }), 2_000)
    expect(stallLimitMs(watch)).toBe(READING_STALL_MS)
  })
})

describe("stateOf", () => {
  test("reports the reading speed from this request's own reports", () => {
    const watch = newWatch("ac_1", "o", 0)
    observe(watch, at("reading", 1, { read: 0, total: 4000, model: "granite4.1:3b-q4_K_M" }), 0)
    observe(watch, at("reading", 2, { read: 2000, total: 4000 }), 100_000)
    const state = stateOf(watch)
    expect(state.active).toBe(true)
    expect(state.readPerSecond).toBeCloseTo(20)
  })

  test("a finished request is not active", () => {
    const watch = newWatch("ac_1", "o", 0)
    observe(watch, at("writing", 1, { done: true }), 0)
    expect(stateOf(watch).active).toBe(false)
    expect(stateOf(undefined).active).toBe(false)
  })
})
