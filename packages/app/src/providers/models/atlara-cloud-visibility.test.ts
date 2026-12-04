// ATLARA: which models the picker lists by default for a connected Atlara Cloud account.
import { expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"

// Older than the picker's six months, as Atlara Cloud's placeholder release date is.
const OLD = "2020-01-01"
const entry = (id: string) => ({ id, name: id, release_date: OLD, cost: { input: 1 } })
const providers = [
  { id: "atlara-cloud", models: { auto: entry("auto"), "model-a": entry("model-a"), "model-b": entry("model-b") } },
  { id: "other", models: { dated: entry("dated") } },
]
// model-b was switched off by the user.
const [store, setStore] = createStore({
  user: [{ providerID: "atlara-cloud", modelID: "model-b", visibility: "hide" as const }],
  recent: [],
  favorite: [],
})

mock.module("@/providers/catalog/providers", () => ({ useProviders: () => ({ connected: () => providers }) }))
mock.module("@/runtime/server/runtime", () => ({
  useGlobal: () => ({ models: { ready: () => true, store, set: setStore } }),
}))

const { createModelsController } = await import("./models")

test("every Atlara Cloud model and Auto are listed, however old; other old models stay hidden", () => {
  createRoot((dispose) => {
    const models = createModelsController(() => undefined)
    const cloud = (modelID: string) => ({ providerID: "atlara-cloud", modelID })

    expect(["auto", "model-a"].map((id) => models.visible(cloud(id)))).toEqual([true, true])
    // One the user switched off stays off.
    expect(models.visible(cloud("model-b"))).toBe(false)
    expect(models.visible({ providerID: "other", modelID: "dated" })).toBe(false)
    dispose()
  })
})
