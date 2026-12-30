import { expect, test } from "bun:test"
import { creditsNeed } from "./atlara-credits-need"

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
