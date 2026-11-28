import { describe, expect, test } from "bun:test"
import {
  describeFill,
  largerModel,
  lastLocalTurn,
  levelFor,
  localWindows,
  outputLimit,
  parseNumCtx,
} from "../src/plugin/atlara-context-guard"

describe("local model windows", () => {
  test("num_ctx from Ollama's parameters text", () => {
    expect(parseNumCtx('num_ctx                        32768\nstop "<|im_end|>"')).toBe(32768)
    expect(parseNumCtx("temperature 0.7")).toBeUndefined()
    expect(parseNumCtx(undefined)).toBeUndefined()
  })

  test("the agent's own numbers first, Ollama's num_ctx for the rest, unknown left out", async () => {
    const calls: string[] = []
    const fetcher = async (url: string, init?: RequestInit) => {
      calls.push(init?.body ? `${url} ${JSON.parse(String(init.body)).model}` : url)
      if (url.endsWith("/v1/models")) return { data: [{ id: "qwen3.5:9b", context_window: 49152 }, { id: "gemma4:e2b" }] }
      const model = JSON.parse(String(init?.body)).model
      if (model === "gemma4:e2b") return { parameters: "num_ctx 16384" }
      throw new Error("not found")
    }
    const windows = await localWindows(["qwen3.5:9b", "gemma4:e2b", "mystery:1b"], fetcher)
    expect(Object.fromEntries(windows)).toEqual({ "qwen3.5:9b": 49152, "gemma4:e2b": 16384 })
    expect(calls.some((call) => call.endsWith("qwen3.5:9b") && call.includes("/api/show"))).toBe(false)
  })

  test("an older agent without context_window still works through Ollama", async () => {
    const fetcher = async (url: string) => {
      if (url.endsWith("/v1/models")) throw new Error("connection refused")
      return { parameters: "num_ctx 8192" }
    }
    expect(Object.fromEntries(await localWindows(["a"], fetcher))).toEqual({ a: 8192 })
  })

  test("the output limit leaves room for the prompt", () => {
    expect(outputLimit(16384, 32000)).toBe(4096)
    expect(outputLimit(200_000, 32000)).toBe(8192)
    expect(outputLimit(2048, undefined)).toBe(1024)
    expect(outputLimit(65536, 2000)).toBe(2000)
  })
})

describe("warning levels", () => {
  test("70% and 90%", () => {
    expect(levelFor(0.5)).toBe(-1)
    expect(levelFor(0.7)).toBe(0)
    expect(levelFor(0.85)).toBe(0)
    expect(levelFor(0.95)).toBe(1)
  })

  test("the suggested larger model is clearly bigger, the biggest one installed", () => {
    const windows = new Map([
      ["small", 8192],
      ["almost", 10000],
      ["big", 32768],
      ["bigger", 65536],
    ])
    expect(largerModel("small", windows)).toBe("bigger")
    expect(largerModel("bigger", windows)).toBeUndefined()
    expect(largerModel("big", new Map([["big", 32768], ["almost", 40000]]))).toBeUndefined()
  })

  test("the explanation says how full, and that Atlara compresses automatically", () => {
    const text = describeFill("qwen3.5:9b", 23_000, 32_768)
    expect(text).toContain("about 70%")
    expect(text).toContain("23K of 33K tokens")
    expect(text).toContain("compress older messages automatically")
    expect(text).toContain("start a new session")
  })
})

describe("lastLocalTurn", () => {
  const turn = (providerID: string, input: number) => ({
    type: "assistant",
    model: { id: "qwen3.5:9b", providerID },
    tokens: { input, output: 500, reasoning: 0, cache: { read: 1000, write: 0 } },
  })

  test("the last local turn's whole prompt and reply", () => {
    expect(lastLocalTurn([{ type: "user" }, turn("atlara", 20_000)])).toEqual({ model: "qwen3.5:9b", used: 21_500 })
  })

  test("nothing for a cloud model or before any reply", () => {
    expect(lastLocalTurn([turn("atlara", 100), turn("atlara-cloud", 50_000)])).toBeUndefined()
    expect(lastLocalTurn([{ type: "user" }])).toBeUndefined()
  })
})
