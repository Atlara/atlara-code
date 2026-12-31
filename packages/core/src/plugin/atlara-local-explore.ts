export * as AtlaraLocalExplorePlugin from "./atlara-local-explore.js"

// ATLARA: the Explore helper runs on this computer's model, so a cloud session's searches cost nothing.
//
// A coding session on a cloud model sends searches ("find where X is handled", "how does Y work") to the Explore
// helper, which reads files with grep, glob and read and reports back. On a cloud model every file it reads is billed,
// and searches are a large share of a session's reading. Explore only reads and reports, which a local model that can
// use tools does well enough, and then the cloud model reads just the short report.
//
// So when a coding model has been chosen for this computer (by the Atlara Engine, or where there is none by the Atlara
// app: GET /api/model-roles, "coding") and Atlara Code offers that model, Explore is given it. A helper's model is: one the
// main agent names explicitly, else the helper's own model, else the session's, so an explicit choice still wins and
// a model set for Explore in the configuration is left alone. Without Atlara, or without a coding model, Explore stays
// on the session's model as before. The choice is checked again every few minutes, so closing Atlara or removing the
// model moves Explore back to the cloud.

import { define } from "@opencode/plugin/effect/plugin"
import { Model } from "@opencode/schema/model"
import { Effect, Schedule } from "effect"
import { Agent } from "../agent.js"
import { AtlaraEngineLink } from "../atlara-engine-link.js"
import { Provider } from "../provider.js"

export const PROVIDER_ID = "atlara"
const MODEL_ROLES = "http://127.0.0.1:27734/api/model-roles"
const EXPLORE = Agent.ID.make("explore")
const RECHECK = "3 minutes"

const comparable = (id: string) =>
  id
    .trim()
    .toLowerCase()
    .replace(/:latest$/, "")

/** The coding model Atlara chose, as Atlara Code offers it, or undefined when it does not offer that model. */
export function exploreModel(roles: unknown, offered: ReadonlyArray<string>): string | undefined {
  const coding = (roles as { coding?: unknown } | undefined)?.coding
  if (typeof coding !== "string" || !coding.trim()) return undefined
  return offered.find((id) => comparable(id) === comparable(coding))
}

export async function fetchRoles(): Promise<unknown> {
  if (AtlaraEngineLink.enabled()) return { coding: AtlaraEngineLink.shared().snapshot.model }
  const response = await fetch(MODEL_ROLES, { signal: AbortSignal.timeout(2_000) })
  if (!response.ok) throw new Error(`model roles answered ${response.status}`)
  return response.json()
}

export const Plugin = define({
  id: "atlara.local-explore",
  effect: Effect.fn(function* (ctx) {
    // The local models Atlara Code offers, as last seen by the provider transform (provider.list() has no models).
    let offered: string[] = []
    let chosen: string | undefined

    yield* ctx.provider.transform((providers) => {
      const record = providers.get(PROVIDER_ID)
      offered = record ? Array.from(record.models.keys()) : []
    })
    yield* ctx.agent.transform((editor) => {
      if (!chosen) return
      editor.update(EXPLORE, (item) => {
        if (item.model) return
        item.model = { providerID: Provider.ID.make(PROVIDER_ID), id: Model.ID.make(chosen!) }
      })
    })

    const check = Effect.gen(function* () {
      if (offered.length === 0 && !AtlaraEngineLink.enabled()) yield* ctx.provider.reload()
      const roles = yield* Effect.tryPromise(fetchRoles).pipe(Effect.orElseSucceed(() => undefined))
      const link = AtlaraEngineLink.enabled() ? AtlaraEngineLink.shared() : undefined
      const next = exploreModel(roles, link?.snapshot.models.map((model) => model.name) ?? offered)
      if (next === chosen) return
      chosen = next
      yield* ctx.agent.reload()
      yield* Effect.logInfo("Atlara Explore helper", { model: next ? `${PROVIDER_ID}/${next}` : "session model" })
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Atlara Explore model check failed", { cause })))

    if (!AtlaraEngineLink.enabled())
      return yield* check.pipe(
        Effect.repeat(Schedule.spaced(RECHECK)),
        Effect.forkScoped({ startImmediately: true }),
        Effect.asVoid,
      )
    // The engine says when its models change.
    const link = AtlaraEngineLink.shared()
    yield* Effect.gen(function* () {
      const seen = link.modelsKey()
      yield* check
      yield* Effect.promise((signal) => link.changed(seen, signal))
    }).pipe(Effect.forever, Effect.forkScoped({ startImmediately: true }))
  }),
})
