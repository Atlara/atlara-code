export * as AtlaraCachePlugin from "./atlara-cache.js"

// ATLARA: say what the prompt cache is worth at the two moments a developer can lose it (CODE-21, phase 1).
//
// 1. Switching model while the cache is warm. The new model has none of the conversation cached, so the next request
//    reads all of it at full price. When that costs enough to matter (`worthAsking`: a credits floor AND well above
//    the session's normal turn), the request waits for a short form: switch now, or stay on the cached model for this
//    message. Only within one provider, because only then can this request still be sent to the previous model.
// 2. Sending a message after the cache has expired. Nothing is cached any more, so whichever model answers reads the
//    whole conversation again: the one moment a switch costs nothing extra. On Atlara Cloud, the model advisor is
//    asked about the new message (the same call as the start-of-session suggestion), and a good-enough model that is
//    at least half the price is offered before the request goes out.
//
// The switch question waits at most `ASK_TIMEOUT`, the expiry suggestion `SUGGESTION_TIMEOUT`; no answer keeps what the
// developer already chose. Everything is an estimate
// from the session's own replies (`@opencode/util/atlara-cache-state`): providers decide how long they keep a cache.
// Local models are free and have no price, so they never ask. Sub-agent sessions never ask.

import { define } from "@opencode/plugin/effect/plugin"
import { Model } from "@opencode/schema/model"
import type { SessionMessage } from "@opencode/schema/session-message"
import {
  averageTurnUSD,
  cacheLifetimeMs,
  cacheState,
  credits,
  formatRemaining,
  formatTokens,
  rebuildUSD,
  worthAsking,
  type Price,
  type Step,
} from "@opencode/util/atlara-cache-state"
import { Clock, DateTime, Duration, Effect, Option } from "effect"
import { Form } from "../form.js"
import { PROVIDER_ID } from "./atlara-cloud.js"
import { advise, atlaraKey, KEEP_PREFIX, SUGGESTION_TIMEOUT, SWITCH_PREFIX, suggestion } from "./atlara-model-suggest.js"
import { remember } from "./atlara-titles.js"

/** A form left unanswered this long keeps the developer's own choice, so a request never waits for an empty room. */
export const ASK_TIMEOUT = Duration.minutes(2)

export const STAY_PREFIX = "Stay on "

/** `providerID/modelID`, the unit a prompt cache belongs to. */
export const modelKey = (ref: { readonly providerID: string; readonly id: string }) => `${ref.providerID}/${ref.id}`

/** The session's finished replies as cache steps, oldest first. */
export function stepsFrom(messages: ReadonlyArray<SessionMessage.Info>): Step[] {
  return messages.flatMap((message) => {
    if (message.type !== "assistant") return []
    const time = message.time.completed ?? message.time.created
    return [
      {
        model: modelKey(message.model),
        at: DateTime.toEpochMillis(time),
        tokens: message.tokens,
        cost: message.cost,
        failed: message.error !== undefined,
      },
    ]
  })
}

/** A model's base price (the first entry without a context tier), or undefined when it has none (free or unknown). */
export function priceFrom(model: Model.Info | undefined): Price | undefined {
  const cost = model?.cost.find((entry) => entry.tier === undefined) ?? model?.cost[0]
  if (!cost || !(cost.input > 0)) return undefined
  return {
    input: cost.input,
    ...(cost.cache.read > 0 ? { cacheRead: cost.cache.read } : {}),
    ...(cost.cache.write > 0 ? { cacheWrite: cost.cache.write } : {}),
  }
}

/** The previous model's warm cache and what switching away from it would cost, when that is worth asking about. */
export type SwitchQuestion = {
  readonly from: string
  readonly to: string
  readonly tokens: number
  readonly credits: number
  readonly remainingMs: number
}

/** The question for a model switch, or undefined when the switch is free enough to just happen. */
export function switchQuestion(input: {
  readonly steps: ReadonlyArray<Step>
  readonly turns: number
  readonly target: string
  readonly now: number
  readonly lifetimeMs: (model: string) => number
  readonly priceOf: (model: string) => Price | undefined
}): SwitchQuestion | undefined {
  const state = cacheState(input.steps, input.now, input.lifetimeMs, input.priceOf)
  if (!state || !state.warm || state.model === input.target) return undefined
  const price = input.priceOf(input.target)
  if (!price) return undefined
  const rebuild = rebuildUSD(state.promptTokens, price)
  if (!worthAsking(rebuild, averageTurnUSD(input.steps, input.turns))) return undefined
  return {
    from: state.model,
    to: input.target,
    tokens: state.promptTokens,
    credits: credits(rebuild),
    remainingMs: state.expiresAt - input.now,
  }
}

/** Whether the session's cache on `model` has expired since a reply big enough that its re-read matters. */
export function expiredWorthMentioning(input: {
  readonly steps: ReadonlyArray<Step>
  readonly turns: number
  readonly model: string
  readonly now: number
  readonly lifetimeMs: (model: string) => number
  readonly priceOf: (model: string) => Price | undefined
}): { readonly tokens: number; readonly at: number } | undefined {
  const state = cacheState(input.steps, input.now, input.lifetimeMs, input.priceOf)
  if (!state || state.warm || state.model !== input.model) return undefined
  const price = input.priceOf(input.model)
  if (!price) return undefined
  if (!worthAsking(rebuildUSD(state.promptTokens, price), averageTurnUSD(input.steps, input.turns))) return undefined
  return { tokens: state.promptTokens, at: state.expiresAt }
}

const nameOf = (key: string) => key.slice(key.indexOf("/") + 1)

export function describeSwitch(question: SwitchQuestion): string {
  return [
    `Switching to ${nameOf(question.to)} now reads the whole conversation again (${formatTokens(question.tokens)} tokens), ` +
      `about ${question.credits} credits.`,
    `${nameOf(question.from)} still has it cached for about ${formatRemaining(question.remainingMs)}, so this message ` +
      "costs much less there. After that, switching costs nothing extra.",
  ].join("\n")
}

export function describeExpired(chosen: string, pick: string, times: number, tokens: number): string {
  const ratio = times >= 10 ? `${Math.round(times)}` : times.toFixed(1).replace(/\.0$/, "")
  return [
    `The prompt cache has expired, so this message reads the whole conversation again (${formatTokens(tokens)} tokens) ` +
      "whichever model answers. Switching now costs nothing extra.",
    `For this message Atlara rates ${pick} as good enough, at about ${ratio}x less than ${chosen}.`,
  ].join("\n")
}

export const Plugin = define({
  id: "atlara.cache",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    // One question per cache: `session|step time|target` for switches, `session|expiry` for expiries.
    const asked = new Set<string>()
    // Models the developer chose to keep after an expiry suggestion, until Atlara Code restarts.
    const kept = new Set<string>()

    const choose = (input: Parameters<typeof forms.ask>[0], wait: Duration.Duration = ASK_TIMEOUT) =>
      forms.ask(input).pipe(
        Effect.timeoutOption(wait),
        Effect.map((state) => {
          if (Option.isNone(state) || state.value.status !== "answered") return undefined
          const raw = state.value.answer["choice"]
          return Array.isArray(raw) ? raw[0] : raw
        }),
      )

    yield* ctx.session.hook("experimental.model.resolve", (event) =>
      Effect.gen(function* () {
        if (event.kind !== "primary" || event.model.id === "auto") return
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        if (session.parentID !== undefined) return
        const messages = yield* ctx.session.context({ sessionID: event.sessionID })
        const steps = stepsFrom(messages)
        if (steps.length === 0) return
        const turns = messages.filter((message) => message.type === "user").length
        const models = (yield* ctx.model.list()).data
        const info = (key: string) => models.find((model) => modelKey(model) === key)
        const lifetimeMs = (key: string) => cacheLifetimeMs(info(key)?.settings?.cache?.ttl)
        const priceOf = (key: string) => priceFrom(info(key))
        const now = yield* Clock.currentTimeMillis
        const target = modelKey(event.model)

        // 1. A switch away from a warm cache.
        const previous = messages.findLast((message) => message.type === "assistant" && message.error === undefined)
        if (previous?.type === "assistant" && previous.model.providerID === event.model.providerID) {
          const question = switchQuestion({ steps, turns, target, now, lifetimeMs, priceOf })
          if (question) {
            const key = `${event.sessionID}|${steps.at(-1)?.at}|${target}`
            if (asked.has(key)) return
            remember(asked, key)
            const choice = yield* choose({
              sessionID: event.sessionID,
              title: "Your prompt cache is still warm",
              metadata: { kind: "atlara.cache-switch", from: question.from, to: question.to },
              fields: [
                {
                  key: "choice",
                  title: `Switch to ${nameOf(question.to)} now?`,
                  description: describeSwitch(question),
                  type: "string",
                  options: [
                    {
                      value: SWITCH_PREFIX + nameOf(question.to),
                      label: SWITCH_PREFIX + nameOf(question.to),
                      description: `Reads the conversation again, about ${question.credits} credits`,
                    },
                    {
                      value: STAY_PREFIX + nameOf(question.from),
                      label: STAY_PREFIX + nameOf(question.from),
                      description: "Uses the cache. You can switch once it expires, at no extra cost",
                    },
                  ],
                  custom: false,
                },
              ],
            })
            if (choice === STAY_PREFIX + nameOf(question.from)) {
              event.model = previous.model
              yield* ctx.session.switchModel({ sessionID: event.sessionID, model: previous.model })
            }
            return
          }
        }

        // 2. The first message after the cache expired: the free moment to move to a cheaper good-enough model.
        if (event.model.providerID !== PROVIDER_ID || kept.has(event.model.id)) return
        const expired = expiredWorthMentioning({ steps, turns, model: target, now, lifetimeMs, priceOf })
        if (!expired) return
        const key = `${event.sessionID}|${expired.at}`
        if (asked.has(key)) return
        remember(asked, key)
        const text = messages.findLast((message) => message.type === "user")
        const words = text?.type === "user" ? text.text?.trim() : undefined
        const apiKey = yield* atlaraKey(ctx)
        if (!words || !apiKey) return
        const found = suggestion(yield* advise(apiKey, event.model.id, words))
        if (!found) return
        const choice = yield* choose({
          sessionID: event.sessionID,
          title: "Cache expired: a cheaper model fits",
          metadata: { kind: "atlara.cache-expired", model: event.model.id, suggested: found.model },
          fields: [
            {
              key: "choice",
              title: `Use ${found.model}?`,
              description: describeExpired(event.model.id, found.model, found.times, expired.tokens),
              type: "string",
              options: [
                {
                  value: SWITCH_PREFIX + found.model,
                  label: SWITCH_PREFIX + found.model,
                  description: "Recommended by Atlara for this message",
                },
                {
                  value: KEEP_PREFIX + event.model.id,
                  label: KEEP_PREFIX + event.model.id,
                  description: "Not suggested again for this model until Atlara Code restarts",
                },
              ],
              custom: false,
            },
          ],
        }, SUGGESTION_TIMEOUT)
        if (choice === SWITCH_PREFIX + found.model) {
          const model = Model.Ref.make({ providerID: event.model.providerID, id: Model.ID.make(found.model) })
          event.model = model
          yield* ctx.session.switchModel({ sessionID: event.sessionID, model })
        } else if (choice === KEEP_PREFIX + event.model.id) remember(kept, event.model.id)
      }).pipe(Effect.catchCause((cause) => Effect.logDebug("cache check skipped", { cause }))),
    )
  }),
})
