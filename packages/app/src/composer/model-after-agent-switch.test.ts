import { describe, expect, test } from "bun:test"
import { modelAfterAgentSwitch } from "./selection"

const claude = { providerID: "atlara-cloud", modelID: "Claude-Opus-5.5" }
const local = { providerID: "atlara", modelID: "qwen3.5:2b-q4_k_m" }
const planOwn = { providerID: "anthropic", modelID: "claude-haiku-5-5" }

describe("Atlara: the model kept when switching Plan and Build", () => {
  test("a first switch keeps the model the person is on", () => {
    expect(modelAfterAgentSwitch({ remembered: undefined, current: claude, agentModel: undefined })).toEqual(claude)
  })

  test("an agent returns to the model it had", () => {
    expect(modelAfterAgentSwitch({ remembered: local, current: claude, agentModel: undefined })).toEqual(local)
  })

  test("an agent with its own configured model gets it (the normal lookup decides)", () => {
    expect(modelAfterAgentSwitch({ remembered: undefined, current: claude, agentModel: planOwn })).toBeUndefined()
  })

  test("nothing chosen yet stays unset", () => {
    expect(modelAfterAgentSwitch({ remembered: undefined, current: undefined, agentModel: undefined })).toBeUndefined()
  })
})
