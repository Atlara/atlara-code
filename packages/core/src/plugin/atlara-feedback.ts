export * as AtlaraFeedbackPlugin from "./atlara-feedback.js"

// ATLARA: thumbs up/down on a turn answered through Atlara Cloud (CODE-21). Each Atlara Cloud response carries the
// router's job id in `X-Request-ID`; this plugin keeps those ids per Session (with when they arrived) and, when the
// developer rates a turn, sends the rating to `POST /v1/jobs/{id}/feedback` for every request the turn made. The router
// uses a rating only for that workspace's own routing (its taskFit), as it does for the Assistant's thumbs.

import { define } from "@opencode/plugin/effect/plugin"
import { AtlaraFeedback } from "@opencode/schema/atlara-feedback"
import { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { DateTime, Effect, Option, Schema, Semaphore } from "effect"
import { BASE_URL, PROVIDER_ID } from "./atlara-cloud.js"
import { atlaraKey } from "./atlara-model-suggest.js"

/** Request ids kept per Session: a long session's oldest turns can no longer be rated, which is fine. */
export const MAX_KEPT = 400
/** A single turn rarely makes more than a few dozen requests; more than this is a runaway loop, not a judgement. */
export const MAX_PER_TURN = 60
const REQUESTS = "requests:"
const RATINGS = "ratings:"

const Request = Schema.Tuple([Schema.String, Schema.Number])
const decodeRequests = Schema.decodeUnknownOption(Schema.Array(Request))
const decodeRatings = Schema.decodeUnknownOption(AtlaraFeedback.Ratings)

export type Request = readonly [id: string, at: number]

/** Adds a request, oldest dropped past `MAX_KEPT`. */
export function keep(requests: ReadonlyArray<Request>, next: Request): Request[] {
  return [...requests, next].slice(-MAX_KEPT)
}

const millis = (value: DateTime.Utc | undefined) => (value === undefined ? undefined : DateTime.toEpochMillis(value))

/**
 * The requests of the turn that `messageID` belongs to: those that arrived after the turn's user message and before the
 * next one. Undefined when the message is not an assistant reply of this Session.
 */
export function turnRequests(
  messages: ReadonlyArray<SessionMessage.Info>,
  messageID: string,
  requests: ReadonlyArray<Request>,
): string[] | undefined {
  const index = messages.findIndex((message) => message.id === messageID)
  if (index === -1 || messages[index]!.type !== "assistant") return undefined
  const before = messages.slice(0, index).findLast((message) => message.type === "user")
  const after = messages.slice(index + 1).find((message) => message.type === "user")
  const start = millis(before?.time.created) ?? Number.NEGATIVE_INFINITY
  const end = millis(after?.time.created) ?? Number.POSITIVE_INFINITY
  return requests
    .filter(([, at]) => at >= start && at < end)
    .map(([id]) => id)
    .slice(-MAX_PER_TURN)
}

const sendRating = (key: string, id: string, rating: AtlaraFeedback.Rating) =>
  Effect.tryPromise(async () => {
    const response = await fetch(`${BASE_URL}/jobs/${encodeURIComponent(id)}/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ rating }),
      signal: AbortSignal.timeout(10_000),
    })
    void response.body?.cancel()
    return response.ok
  }).pipe(Effect.orElseSucceed(() => false))

export const Plugin = define({
  id: "atlara.feedback",
  effect: Effect.fn(function* (ctx) {
    // One writer at a time: responses of parallel requests would otherwise drop each other's ids.
    const lock = Semaphore.makeUnsafe(1)

    const requests = (sessionID: string) =>
      ctx.storage.get(REQUESTS + sessionID).pipe(Effect.map((value) => Option.getOrElse(decodeRequests(value), () => [])))
    const ratings = (sessionID: string) =>
      ctx.storage.get(RATINGS + sessionID).pipe(Effect.map((value) => Option.getOrElse(decodeRatings(value), () => ({}))))

    yield* ctx.session.hook(
      "http.response",
      Effect.fn(function* (event) {
        const id = event.response.headers.get("x-request-id")
        if (!id || !event.response.ok) return
        const at = Date.now()
        yield* lock.withPermit(
          requests(event.sessionID).pipe(
            Effect.flatMap((kept) => ctx.storage.set(REQUESTS + event.sessionID, keep(kept, [id, at]).map(([rid, rat]) => [rid, rat]))),
          ),
        )
      }, Effect.catchCause((cause) => Effect.logDebug("atlara feedback: could not keep a request id", { cause }))),
      { providerID: PROVIDER_ID },
    )

    yield* ctx.rpc
      .register(AtlaraFeedback.Definition, {
        get: (input) => ratings(input.sessionID),
        rate: (input) =>
          Effect.gen(function* () {
            const messages = yield* ctx.session.context({ sessionID: Session.ID.make(input.sessionID) })
            const ids = turnRequests(messages, input.messageID, yield* requests(input.sessionID)) ?? []
            const key = yield* atlaraKey(ctx)
            if (!key || ids.length === 0) return { rating: "" as const, sent: 0 }
            const results = yield* Effect.forEach(ids, (id) => sendRating(key, id, input.rating), { concurrency: 4 })
            const sent = results.filter(Boolean).length
            if (sent === 0) return { rating: "" as const, sent }
            yield* lock.withPermit(
              ratings(input.sessionID).pipe(
                Effect.flatMap((current) => {
                  const next: Record<string, AtlaraFeedback.Rating> = { ...current }
                  if (input.rating) next[input.messageID] = input.rating
                  else delete next[input.messageID]
                  return ctx.storage.set(RATINGS + input.sessionID, next)
                }),
              ),
            )
            return { rating: input.rating, sent }
          }).pipe(Effect.orElseSucceed(() => ({ rating: "" as const, sent: 0 }))),
      })
      .pipe(Effect.orDie)
  }),
})
