export * as AtlaraModelSuggestPlugin from "./atlara-model-suggest.js"

// ATLARA: at the start of a session on Atlara Cloud, suggest a cheaper model when one is good enough for the task.
//
// A developer picks a model once and keeps it for everything. On 2026-12-02 a tester ran a 1M-window model at
// $2.08/M input on every step of every session. Atlara's model advisor (POST /v1/model-advice: free, runs and bills
// nothing, stores no text) already judges a request the way model="auto" does: task type, how hard it is, and the
// cheapest model in the workspace that is good enough. Here it judges the session's first message, once.
//
// When the advisor's pick is good enough for the request and costs at most half the chosen model's estimate, a short
// form offers it: switch, or keep the chosen model. It is asked only on a session's first request, never in a
// sub-agent's session, and never again for a model the developer chose to keep (until Atlara Code restarts). The
// first reply runs on the chosen model while the developer decides; a switch applies from the next request.
// Anything that goes wrong (offline, advisor switched off for the workspace, rate limit) just skips the suggestion.

import { define, type Context } from "@opencode/plugin/effect/plugin"
import { Model } from "@opencode/schema/model"
import type { Session } from "@opencode/schema/session"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { Duration, Effect, FiberMap, Option } from "effect"
import { Form } from "../form.js"
import { Provider } from "../provider.js"
import { BASE_URL, PROVIDER_ID } from "./atlara-cloud.js"
import { AtlaraCodingLevels } from "../atlara-coding-levels.js"
import { remember } from "./atlara-titles.js"

/** A model suggestion is an offer, not a question: it closes by itself, keeping the developer's model, unless answered. */
export const SUGGESTION_TIMEOUT = Duration.seconds(6)

const ADVICE_URL = `${BASE_URL}/model-advice`
/** Only a model at least this many times cheaper for the request is worth interrupting the developer for. */
export const MIN_SAVING = 2
/** The advisor reads a long request as its start, middle and end; there is no use sending more than this. */
const MAX_TEXT = 20_000

export const SWITCH_PREFIX = "Switch to "
export const KEEP_PREFIX = "Keep "

type Cost = { readonly network_usd?: number; readonly hosted_usd?: number }

/** The fields of the advisor's answer used here. */
export type Advice = {
  readonly recommended?: string
  readonly candidates?: ReadonlyArray<{ readonly model?: string; readonly adequate?: boolean; readonly estimated_cost?: Cost }>
  readonly requested?: { readonly model?: string; readonly usable?: boolean; readonly estimated_cost?: Cost }
}

/**
 * The advisor's request: the first message, the chosen model, and a tool, since a coding agent always sends tools
 * and the advisor then judges coding with tool use rather than plain chat.
 */
export function adviceBody(model: string, text: string) {
  return {
    model,
    messages: [{ role: "user", content: text.slice(0, MAX_TEXT) }],
    tools: [
      {
        type: "function",
        function: { name: "read", description: "Read a file", parameters: { type: "object", properties: {} } },
      },
    ],
  }
}

/** What Atlara would bill for the request: on its own key when it can, else on its machine network. */
const estimate = (cost: Cost | undefined) => cost?.hosted_usd ?? cost?.network_usd

/** The model to suggest and how many times cheaper it is for this request, or undefined when nothing is worth it. */
export function suggestion(advice: Advice): { model: string; times: number } | undefined {
  const pick = advice.recommended
  const chosen = advice.requested
  if (!pick || !chosen?.usable || !chosen.model || pick === chosen.model) return undefined
  const candidate = advice.candidates?.find((entry) => entry.model === pick)
  if (!candidate?.adequate) return undefined
  const chosenCost = estimate(chosen.estimated_cost)
  const pickCost = estimate(candidate.estimated_cost)
  if (!chosenCost || !pickCost || chosenCost <= 0 || pickCost <= 0) return undefined
  const times = chosenCost / pickCost
  return times >= MIN_SAVING ? { model: pick, times } : undefined
}

/** The form's explanation. */
export function describeSuggestion(chosen: string, pick: string, times: number): string {
  const ratio = times >= 10 ? `${Math.round(times)}` : times.toFixed(1).replace(/\.0$/, "")
  return [
    `For this task Atlara rates ${pick} as good enough, at about ${ratio}x less than ${chosen}.`,
    `This reply is already running on ${chosen}. If you switch, the rest of the session uses ${pick}; ` +
      "you can change the model at any time.",
  ].join("\n")
}

type FirstMessage = { readonly type: string; readonly text?: string }

/** The first request's message, or undefined once the session has a reply (it is not the start any more). */
export function firstMessage(messages: ReadonlyArray<FirstMessage>): string | undefined {
  if (messages.some((message) => message.type === "assistant")) return undefined
  const text = messages.findLast((message) => message.type === "user")?.text?.trim()
  return text ? text : undefined
}

/** The Atlara Cloud key this computer uses: the device credential, a pasted key or a browser sign-in's token. */
export const atlaraKey = (ctx: Context) =>
  Effect.gen(function* () {
    const env = DeviceCredential.key()
    if (env) return env
    const connection = yield* ctx.integration.connection.active(PROVIDER_ID)
    if (!connection) return undefined
    const credential = yield* ctx.integration.connection.resolve(connection)
    // A pasted key, or the one a browser sign-in brought back.
    if (credential?.type === "oauth") return credential.access
    return credential?.type === "key" ? credential.key : undefined
  })

/** Asks Atlara's model advisor about one request. Free: it runs and bills nothing and stores no text. */
export const advise = (key: string, model: string, text: string) =>
  Effect.tryPromise(async () => {
    const response = await fetch(ADVICE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(adviceBody(model, text)),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) throw new Error(`model advice answered ${response.status}`)
    return (await response.json()) as Advice
  })

export const Plugin = define({
  id: "atlara.model-suggest",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    // Sessions already judged, and models the developer chose to keep.
    const judged = new Set<string>()
    const kept = new Set<string>()
    const pending = yield* FiberMap.make<string>()

    const apiKey = atlaraKey(ctx)

    const suggest = Effect.fn("AtlaraModelSuggest.suggest")(function* (sessionID: Session.ID, chosen: string, text: string) {
      const key = yield* apiKey
      if (!key) return
      const found = suggestion(yield* advise(key, chosen, text))
      if (!found || kept.has(chosen)) return
      if (!AtlaraCodingLevels.enoughForCloud(AtlaraCodingLevels.of(found.model))) return // not in the model list
      // Closes by itself after SUGGESTION_TIMEOUT (interrupting the ask cancels the form): an offer, not a question.
      const answered = yield* forms.ask({
        sessionID,
        title: "A cheaper model fits this task",
        metadata: { kind: "atlara.model-suggest", model: chosen, suggested: found.model },
        fields: [
          {
            key: "choice",
            title: `Use ${found.model}?`,
            description: describeSuggestion(chosen, found.model, found.times),
            type: "string",
            options: [
              {
                value: SWITCH_PREFIX + found.model,
                label: SWITCH_PREFIX + found.model,
                description: "Recommended by Atlara for this task",
              },
              {
                value: KEEP_PREFIX + chosen,
                label: KEEP_PREFIX + chosen,
                description: "Not suggested again for this model until Atlara Code restarts",
              },
            ],
            custom: false,
          },
        ],
      }).pipe(Effect.timeoutOption(SUGGESTION_TIMEOUT))
      if (Option.isNone(answered) || answered.value.status !== "answered") return
      const raw = answered.value.answer["choice"]
      const choice = Array.isArray(raw) ? raw[0] : raw
      if (choice === SWITCH_PREFIX + found.model) {
        return yield* ctx.session.switchModel({
          sessionID,
          model: { providerID: Provider.ID.make(PROVIDER_ID), id: Model.ID.make(found.model) },
        })
      }
      if (choice === KEEP_PREFIX + chosen) remember(kept, chosen)
    })

    yield* ctx.session.hook(
      "experimental.model.resolve",
      (event) =>
        Effect.gen(function* () {
          if (event.kind !== "primary" || event.model.id === "auto" || kept.has(event.model.id)) return
          if (judged.has(event.sessionID)) return
          remember(judged, event.sessionID)
          const session = yield* ctx.session.get({ sessionID: event.sessionID })
          if (session.parentID !== undefined) return
          const text = firstMessage(yield* ctx.session.context({ sessionID: event.sessionID }))
          if (!text) return
          // Asked in the background: the request goes ahead while the advisor answers and the developer decides.
          yield* FiberMap.run(
            pending,
            event.sessionID,
            suggest(event.sessionID, event.model.id, text).pipe(
              Effect.catchCause((cause) => Effect.logDebug("model suggestion skipped", { sessionID: event.sessionID, cause })),
            ),
          )
        }).pipe(Effect.catchCause((cause) => Effect.logDebug("model suggestion check failed", { cause }))),
      { providerID: Provider.ID.make(PROVIDER_ID) },
    )
  }),
})
