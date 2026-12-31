import { expect, test } from "bun:test"
import { readableModelName, readableModelNames } from "../src/atlara-model-name"

test("ids read as names", () => {
  for (const [id, name] of [
    ["anthropic/claude-opus-5-6", "Claude Opus 5.6"],
    ["claude-haiku-5.5", "Claude Haiku 5.5"],
    ["DeepSeek-V4.1-Flash", "DeepSeek V4.1 Flash"],
    ["deepseek/deepseek-v4-flash", "DeepSeek V4 Flash"],
    ["gpt-6-1-terra", "GPT 6.1 Terra"],
    ["mistralai/Devstral-Small-2-24B-Instruct-2512", "Devstral Small 2 24B Instruct 2512"],
    ["qwen3.5:2b-q4_K_M", "Qwen3.5 2B"],
    ["llama4:scout", "Llama4 Scout"],
    ["phi4-mini:latest", "Phi4 Mini"],
    ["llamacpp:4dbf5cc07b7e", "llamacpp:4dbf5cc07b7e"],
    ["hf.co/org/model:7b", "hf.co/org/model:7b"],
  ])
    expect(readableModelName(id!)).toBe(name!)
})

test("two models that would read the same keep their ids", () => {
  const names = readableModelNames(["qwen3.5:2b-q4_K_M", "qwen3.5:2b-q8_0", "gemma4:9b"])
  expect([...names.values()]).toEqual(["qwen3.5:2b-q4_K_M", "qwen3.5:2b-q8_0", "Gemma4 9B"])
})
