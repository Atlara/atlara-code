import { describe, expect, test } from "bun:test"
import { exploreModel } from "../src/plugin/atlara-local-explore"

describe("local Explore model", () => {
  const offered = ["qwen3.5:9b", "gemma4:e2b"]

  test("uses Atlara's coding model when Atlara Code offers it", () => {
    expect(exploreModel({ coding: "qwen3.5:9b" }, offered)).toBe("qwen3.5:9b")
  })

  test("matches regardless of case and a :latest tag", () => {
    expect(exploreModel({ coding: "Gemma4:E2B:latest" }, offered)).toBe("gemma4:e2b")
    expect(exploreModel({ coding: "phi4-mini" }, ["phi4-mini:latest"])).toBe("phi4-mini:latest")
  })

  test("stays on the session's model without a usable choice", () => {
    expect(exploreModel({ coding: "llama3.1:8b" }, offered)).toBeUndefined()
    expect(exploreModel({}, offered)).toBeUndefined()
    expect(exploreModel({ coding: "  " }, offered)).toBeUndefined()
    expect(exploreModel(undefined, offered)).toBeUndefined()
    expect(exploreModel({ coding: "qwen3.5:9b" }, [])).toBeUndefined()
  })
})
