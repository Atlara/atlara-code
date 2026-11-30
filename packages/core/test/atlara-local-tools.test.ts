import { describe, expect, test } from "bun:test"
import profile from "../../../atlara/opencode.local.json"
import { dropCloudOnlyTools } from "../src/plugin/atlara-local-tools"

const tools = () => ({ read: {}, grep: {}, subagent: {} })

describe("Atlara sub-agents for cloud models only", () => {
  test("a model on this computer gets no sub-agent tool", () => {
    for (const provider of ["atlara", "lmstudio", "ollama"]) {
      const list = tools()
      dropCloudOnlyTools(provider, list)
      expect(Object.keys(list).sort()).toEqual(["grep", "read"])
    }
  })

  test("a cloud model keeps it", () => {
    for (const provider of ["atlara-cloud", "anthropic", "openrouter"]) {
      const list = tools()
      dropCloudOnlyTools(provider, list)
      expect(Object.keys(list)).toContain("subagent")
    }
  })

  test("the Atlara profile no longer switches sub-agents off for every model", () => {
    expect((profile as { tools?: Record<string, boolean> }).tools?.subagent).toBeUndefined()
  })
})
