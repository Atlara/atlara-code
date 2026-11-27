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
