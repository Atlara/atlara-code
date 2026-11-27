// ATLARA: the message for a model removed in Atlara.
import { expect, test } from "bun:test"
import { AtlaraModelGuardPlugin as Guard } from "@opencode/core/plugin/atlara-model-guard"

test("recognises a missing model in the runtimes' wordings", () => {
  expect(Guard.isMissingModel(404, `{"error":{"message":"model 'qwen3.5:2b-q4_K_M' not found"}}`)).toBe(true)
  expect(Guard.isMissingModel(404, `{"error":"model \\"qwen3:4b\\" not found, try pulling it first"}`)).toBe(true)
  expect(Guard.isMissingModel(400, `{"error":"no such model: lfm2"}`)).toBe(true)
  expect(Guard.isMissingModel(500, `{"error":"out of memory"}`)).toBe(false)
  expect(Guard.isMissingModel(200, `model x not found`)).toBe(false)
})

test("says what to do instead", () => {
  expect(Guard.missingModelMessage("qwen3.5:2b", [])).toContain("no other model is")
  const message = Guard.missingModelMessage("qwen3.5:2b", ["a", "b", "c", "d"])
  expect(message).toContain("installed: a, b, c and 1 more")
  expect(message).toContain("download it again in Atlara")
})

test("never offers the missing model as its own alternative", () => {
  expect(Guard.missingModelMessage("qwen3.5:2b", ["qwen3.5:2b:latest"])).toContain("no other model is")
})
