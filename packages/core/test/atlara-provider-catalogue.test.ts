import { afterEach, describe, expect, test } from "bun:test"
import snapshotText from "../src/models-dev/snapshot.txt" with { type: "text" }
import { ATLARA_PROVIDERS, trimCatalogue } from "../src/models-dev"

const catalogue = JSON.parse(snapshotText) as Record<string, { models?: Record<string, unknown> }>
const modelCount = (value: Record<string, { models?: Record<string, unknown> }>) =>
  Object.values(value).reduce((sum, provider) => sum + Object.keys(provider.models ?? {}).length, 0)

afterEach(() => {
  delete process.env.ATLARA_ALL_PROVIDERS
})

describe("Atlara's provider catalogue", () => {
  test("keeps only the listed providers", () => {
    const trimmed = trimCatalogue({ anthropic: {}, openrouter: {}, "obscure-gateway": {} })
    expect(Object.keys(trimmed).sort()).toEqual(["anthropic", "openrouter"])
  })

  test("ATLARA_ALL_PROVIDERS=1 keeps every provider", () => {
    process.env.ATLARA_ALL_PROVIDERS = "1"
    expect(Object.keys(trimCatalogue({ anthropic: {}, "obscure-gateway": {} })).length).toBe(2)
  })

  test("every listed models.dev provider exists in the bundled catalogue (no typos)", () => {
    const ours = new Set(["atlara", "atlara-cloud"]) // added by Atlara's own plugins, not models.dev
    const missing = [...ATLARA_PROVIDERS].filter((id) => !ours.has(id) && !(id in catalogue))
    expect(missing).toEqual([])
  })

  test("the bundled catalogue shrinks to a fraction of its models", () => {
    const all = modelCount(catalogue)
    const kept = modelCount(trimCatalogue(catalogue) as typeof catalogue)
    expect(kept).toBeGreaterThan(1000)
    expect(kept / all).toBeLessThan(0.25)
  })
})
