import { expect, test } from "bun:test"
import { atlaraGroupOrder, costLevel, creditsNeed } from "./atlara-credits-need"

const model = (id: string, provider = "atlara-cloud") => ({ id, provider: { id: provider } })

test("Auto takes credits and goes on without them, and every other Atlara Cloud model needs them", () => {
  expect(creditsNeed(model("auto"), false)).toBe("auto")
  expect(creditsNeed(model("auto"), true)).toBe("free")
  expect(creditsNeed(model("glm-5"), false)).toBe("uses")
  expect(creditsNeed(model("glm-5"), true)).toBe("missing")
})

test("models Atlara does not bill get no label", () => {
  expect(creditsNeed(model("auto", "github-copilot"), true)).toBeUndefined()
  expect(creditsNeed(model("qwen3.5:4b", "atlara"), true)).toBeUndefined()
})

test("models on this computer come first, then Atlara Cloud; the rest keep their own order", () => {
  expect(["openai", "atlara-cloud", "anthropic", "atlara"].sort(atlaraGroupOrder)).toEqual([
    "atlara",
    "atlara-cloud",
    "openai",
    "anthropic",
  ])
})

test("only a cost level from the catalogue is shown", () => {
  expect(costLevel("$$$")).toBe("$$$")
  for (const other of [undefined, "", "$$$$$$", "$2", "free"]) expect(costLevel(other)).toBeUndefined()
})
