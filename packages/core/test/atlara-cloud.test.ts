// ATLARA: Atlara Cloud's catalogue becomes a provider through the same decoder as every other provider.
import { expect, test } from "bun:test"
import { Effect } from "effect"
import { AtlaraCloudPlugin as Cloud } from "@opencode/core/plugin/atlara-cloud"
import { ModelsDev } from "@opencode/core/models-dev"

const catalogue: Cloud.CatalogueModel[] = [
  {
    model_id: "Claude-Sonnet-5.5",
    capabilities: ["chat", "tool_use", "vision", "reasoning"],
    context_window: 1_000_000,
    price_in_hosted: 3,
    price_out_hosted: 15,
  },
  { model_id: "Qwen3.5-9B", capabilities: ["chat", "tool_use"], context_window: 32_768, price_in: 0.1, price_out: 0.3 },
  { model_id: "Old-Model", capabilities: ["chat", "tool_use"], deprecated: true },
  { model_id: "Whisper", capabilities: ["audio"] },
  { model_id: "Chat-Only", capabilities: ["chat"] },
]

test("keeps current chat models that can use tools", () => {
  expect(Cloud.catalogueModels(catalogue).map((model) => model.id)).toEqual(["Claude-Sonnet-5.5", "Qwen3.5-9B"])
})

test("decodes as a provider with auto first, a fixed Atlara address and the env key", async () => {
  const text = JSON.stringify(Cloud.rawProvider(Cloud.catalogueModels(catalogue)))
  const [snapshot] = await Effect.runPromise(ModelsDev.decodeSnapshot(text))
  expect(String(snapshot.info.id)).toBe("atlara-cloud")
  expect(snapshot.environment).toEqual(["ATLARA_API_KEY"])
  expect(snapshot.models.map((model) => String(model.id))).toEqual(["auto", "Claude-Sonnet-5.5", "Qwen3.5-9B"])
  expect(JSON.stringify(snapshot)).toContain("https://api.atlara.ai/v1")
})

test("prices cached prompt tokens from the catalogue's cache discount", async () => {
  const entry: Cloud.CatalogueModel = {
    model_id: "moonshotai/kimi-k3.1-pro",
    capabilities: ["chat", "tool_use"],
    price_in_hosted: 2.08,
    price_out_hosted: 10.4,
    cache_pricing: { deepinfra: { read_multiplier: 0.1 }, openrouter: { read_multiplier: 0.25 } },
  }
  const text = JSON.stringify(Cloud.rawProvider(Cloud.catalogueModels([entry, catalogue[1]])))
  const [snapshot] = await Effect.runPromise(ModelsDev.decodeSnapshot(text))
  const kimi = snapshot.models.find((model) => String(model.id) === "moonshotai/kimi-k3.1-pro")!
  expect(Number(kimi.cost[0].cache.read)).toBeCloseTo(0.52)
  const qwen = snapshot.models.find((model) => String(model.id) === "Qwen3.5-9B")!
  expect(Number(qwen.cost[0].cache.read)).toBe(0)
})

test("cost levels are Atlara's own, and anything else is left out", () => {
  expect(
    Cloud.costLevels([
      { model_id: "a", cost_symbol: "$$" },
      { model_id: "b" },
      { model_id: "c", cost_symbol: "$$$$$$" },
      { model_id: "d", cost_symbol: "12" },
    ]),
  ).toEqual({ a: "$$" })
})

test("reads coding levels by id and by a local model's plain name, and leaves out anything else", () => {
  expect(
    Cloud.codingLevels([
      { model_id: "gemma4:12b", ollama_name: "gemma4:12b-it-q8_0", coding_level: 2 },
      { model_id: "qwen/qwen3.8-27b", ollama_name: "qwen3.8:27b-q8_0", coding_level: 4 },
      { model_id: "small:3b", coding_level: 0 },
      { model_id: "unrated" },
      { model_id: "odd", coding_level: 9 },
    ]),
  ).toEqual({ "gemma4:12b": 2, "qwen/qwen3.8-27b": 4, "qwen3.8:27b": 4, "small:3b": 0 })
})

test("cloud models known to code below level 2 are left out; unrated ones stay", () => {
  const model = (model_id: string, coding_level?: number) => ({
    model_id,
    capabilities: ["chat", "tool_use"],
    ...(coding_level === undefined ? {} : { coding_level }),
  })
  const shown = Cloud.catalogueModels([model("zero", 0), model("one", 1), model("two", 2), model("unrated")])
  expect(shown.map((item) => item.id)).toEqual(["two", "unrated"])
})
