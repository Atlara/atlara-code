export * as AtlaraCloudPlugin from "./atlara-cloud.js"

// ATLARA: "Atlara Cloud", the online half of Atlara in Atlara Code. Offline, models come from the Atlara
// app on this computer ("Atlara (this computer)", the local profile). Online, a developer connects in the
// browser (atlara-cloud-sign-in.ts) or pastes an Atlara API key, like any key-based provider, and picks any
// model in Atlara's catalogue, or "auto" (Atlara picks per request). The address is fixed to Atlara's API: the
// key cannot be pointed anywhere else. Nothing is fetched until a key is connected, so an offline developer makes
// no network calls.

import { define } from "@opencode/plugin/effect/plugin"
import { Integration } from "@opencode/schema/integration"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { plainCopy, readableModelNames } from "@opencode/util/atlara-model-name"
import { Effect, Stream } from "effect"
import { AtlaraCodingLevels } from "../atlara-coding-levels.js"
import { ModelsDev } from "../models-dev.js"
import { AtlaraCloudSignIn } from "./atlara-cloud-sign-in.js"

export const PROVIDER_ID = "atlara-cloud"
export const BASE_URL = "https://api.atlara.ai/v1"
export const ENV_KEY = "ATLARA_API_KEY"
const CATALOGUE_URL = `${BASE_URL}/model-catalogue`
const SDK = { aisdk: "@ai-sdk/openai-compatible", opencodeai: "@opencode/ai/providers/openai-compatible" }

/** An entry of Atlara's public model catalogue (GET /v1/model-catalogue), the fields used here. */
export type CatalogueModel = {
  readonly model_id?: string
  readonly capabilities?: ReadonlyArray<string>
  readonly context_window?: number
  readonly deprecated?: boolean
  readonly price_in?: number
  readonly price_out?: number
  readonly price_in_hosted?: number
  readonly price_out_hosted?: number
  /** How much the model costs next to the others, "$" to "$$$$$"; absent when it has no price yet. */
  readonly cost_symbol?: string
  /** How well the model codes, 0 to 5; absent when Atlara has not rated it. */
  readonly coding_level?: number
  readonly ollama_name?: string
  /** Per serving provider: cached prompt tokens bill at input price x read_multiplier. */
  readonly cache_pricing?: Readonly<Record<string, { readonly read_multiplier?: number }>>
}

/**
 * The cache-read price per million tokens, or undefined when the catalogue gives none. A model can be served
 * by several providers with different cache discounts; the largest multiplier is used so the estimate never
 * shows less than Atlara bills. It is only a fallback: Atlara's responses report what was billed (usage.cost).
 */
export function cacheReadPrice(input: number, entry: CatalogueModel) {
  const multipliers = Object.values(entry.cache_pricing ?? {})
    .map((route) => route?.read_multiplier)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1)
  return multipliers.length === 0 ? undefined : input * Math.max(...multipliers)
}

const api = { "chat-completions": { base_url: BASE_URL, sdk: SDK } }
// The catalogue format requires a release date; Atlara's catalogue has none, and nothing here sorts by it.
const RELEASE_DATE = "2026-01-01"

const AUTO = {
  id: "auto",
  type: "chat",
  release_date: RELEASE_DATE,
  name: "Atlara Auto",
  modalities: { input: ["text"], output: ["text"] },
  capabilities: { tools: { supported: true }, reasoning: { supported: false }, temperature: true },
  limit: { context: 200_000, output: 32_000 },
  api,
}

/** The catalogue models a coding agent can use (chat with tools, not deprecated, not known to code badly), in models.dev's raw shape. */
export function catalogueModels(entries: ReadonlyArray<CatalogueModel>) {
  const names = readableModelNames(entries.flatMap((entry) => entry.model_id?.trim() || []))
  return entries.flatMap((entry) => {
    const id = entry.model_id?.trim()
    const capabilities = entry.capabilities ?? []
    if (!id || entry.deprecated || !capabilities.includes("chat") || !capabilities.includes("tool_use")) return []
    if (!AtlaraCodingLevels.enoughForCloud(entry.coding_level)) return []
    const context = entry.context_window && entry.context_window > 0 ? entry.context_window : 128_000
    const input = entry.price_in_hosted ?? entry.price_in
    const output = entry.price_out_hosted ?? entry.price_out
    const cacheRead = input === undefined ? undefined : cacheReadPrice(input, entry)
    return [
      {
        id,
        type: "chat",
        release_date: RELEASE_DATE,
        name: names.get(id) ?? id,
        modalities: {
          input: ["text", ...(capabilities.includes("vision") ? ["image/png", "image/jpeg", "image/webp"] : [])],
          output: ["text"],
        },
        capabilities: {
          tools: { supported: true },
          reasoning: { supported: capabilities.includes("reasoning") },
          temperature: true,
        },
        limit: { context, output: Math.min(32_000, context) },
        ...(input !== undefined && output !== undefined
          ? {
              cost: {
                text: {
                  input: { price: input, ...(cacheRead !== undefined ? { cache: { read: cacheRead } } : {}) },
                  output: { price: output },
                },
              },
            }
          : {}),
        api,
      },
    ]
  })
}

/** The provider in models.dev's raw catalogue shape, decoded by the same code as every other provider. */
export function rawProvider(models: ReadonlyArray<object>) {
  return {
    [PROVIDER_ID]: {
      id: PROVIDER_ID,
      name: "Atlara",
      doc: "https://atlara.ai",
      env: [ENV_KEY],
      models: Object.fromEntries([AUTO, ...models].map((model) => [(model as { id: string }).id, model])),
    },
  }
}

/** Each model's cost level, for the model picker. Atlara sets it; nothing is worked out here. */
export function costLevels(entries: ReadonlyArray<CatalogueModel>): Record<string, string> {
  return Object.fromEntries(
    entries.flatMap(({ model_id: id, cost_symbol: symbol }) =>
      id && typeof symbol === "string" && /^\${1,5}$/.test(symbol) ? [[id.trim(), symbol]] : [],
    ),
  )
}

/** The levels of the catalogue fetched last. Every open project shows the same catalogue. */
let levels: Record<string, string> = {}
export const currentCostLevels = () => levels

/** Each rated model's coding level, by its id and, for one that runs on computers, by its plain name there. */
export function codingLevels(entries: ReadonlyArray<CatalogueModel>): Record<string, number> {
  const levels: Record<string, number> = {}
  for (const { model_id: id, ollama_name: local, coding_level: level } of entries) {
    if (!id || level === undefined || !Number.isInteger(level) || level < 0 || level > 5) continue
    levels[id.trim()] = level
    if (!local) continue
    const name = plainCopy(local)
    levels[name] = Math.min(level, levels[name] ?? level)
  }
  return levels
}

const fetchCatalogue = Effect.tryPromise(async () => {
  const response = await fetch(CATALOGUE_URL, { signal: AbortSignal.timeout(8_000) })
  if (!response.ok) throw new Error(`Atlara catalogue answered ${response.status}`)
  const body = (await response.json()) as { data?: CatalogueModel[] }
  levels = costLevels(body.data ?? [])
  AtlaraCodingLevels.use(codingLevels(body.data ?? []))
  return catalogueModels(body.data ?? [])
})

export const Plugin = define({
  id: "atlara.cloud",
  effect: Effect.fn(function* (ctx) {
    const integrationID = Integration.ID.make(PROVIDER_ID)
    const state: { snapshot: ModelsDev.Snapshot | undefined; loaded: boolean } = { snapshot: undefined, loaded: false }

    const connected = Effect.gen(function* () {
      if (DeviceCredential.key()) return true
      return (yield* ctx.integration.connection.active(PROVIDER_ID)) !== undefined
    })

    // Builds the provider: "auto" always (so Connect lists Atlara Cloud), the catalogue once a key is connected.
    const build = Effect.fn("AtlaraCloud.build")(function* () {
      // loaded = the catalogue is in this build; compared with `connected` to decide when to rebuild.
      state.loaded = false
      const models = (yield* connected)
        ? yield* fetchCatalogue.pipe(
            Effect.tap(() => Effect.sync(() => (state.loaded = true))),
            Effect.catch((error) =>
              Effect.logWarning("Atlara Cloud catalogue unavailable; offering auto only", {
                error: String(error),
              }).pipe(
                Effect.tap(() => Effect.sync(() => AtlaraCodingLevels.use(undefined))),
                Effect.as([] as object[]),
              ),
            ),
          )
        : []
      const [snapshot] = yield* ModelsDev.decodeSnapshot(JSON.stringify(rawProvider(models))).pipe(
        Effect.orElseSucceed(() => [] as ModelsDev.Snapshot[]),
      )
      state.snapshot = snapshot
    })

    yield* build()
    yield* ctx.integration.transform((integrations) => {
      integrations.update(integrationID, (integration) => (integration.name = "Atlara"))
      integrations.method.update({
        integrationID,
        method: AtlaraCloudSignIn.METHOD,
        authorize: () => AtlaraCloudSignIn.authorize(),
        label: AtlaraCloudSignIn.label,
      })
      integrations.method.update({ integrationID, method: { type: "key" } })
      integrations.method.update({ integrationID, method: { type: "env", names: [ENV_KEY] } })
    })
    yield* ctx.provider.transform((providers) => {
      if (!state.snapshot) return
      providers.add({ info: { ...state.snapshot.info, integrationID }, models: state.snapshot.models })
    })

    // A key connected (or removed) while running: load the catalogue then, without a restart. Adding or
    // switching a key publishes credential events, not integration.updated (which fires only when the
    // list of integrations changes), so all three are watched. Subscribed before the reload below, so a
    // change landing during start-up is not missed.
    yield* ctx.event.subscribe({ types: ["integration.updated", "credential.updated", "credential.switched"] }).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          if ((yield* connected) === state.loaded) return
          yield* build()
          yield* ctx.integration.reload().pipe(Effect.andThen(ctx.provider.reload()))
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("Atlara Cloud refresh failed", { cause }))),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    // The lists may have been built before these transforms registered (build() waits on the network).
    yield* ctx.integration.reload().pipe(Effect.andThen(ctx.provider.reload()))
    // A key saved while build() ran was not seen by it, and its event may have come before the subscription.
    if ((yield* connected) !== state.loaded) {
      yield* build()
      yield* ctx.integration.reload().pipe(Effect.andThen(ctx.provider.reload()))
    }
  }),
})
