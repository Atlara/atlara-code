export * as AtlaraCloudKeyPlugin from "./atlara-cloud-key.js"

// ATLARA: an Atlara Cloud key that stopped working (revoked on the dashboard, or never valid) must say so where the
// developer looks, not only as a failed reply. The key is checked once it is connected (GET /v1/models: free, needs a
// key) and on every rejected request. A dead key marks the connection "Needs sign-in" in Settings -> Providers and
// in the model picker, whose button signs in again (a new key), and the reply's error says how to fix it, with a link
// to the dashboard's API Keys page for a key made by hand.

import { define, type Context } from "@opencode/plugin/effect/plugin"
import { Effect, Stream } from "effect"
import { BASE_URL, PROVIDER_ID } from "./atlara-cloud.js"

export const KEYS_URL = "https://cloud.atlara.ai/enterprise#/keys"
const CHECK_URL = `${BASE_URL}/models`

/** Router error codes that mean this key will never work again; a new one is needed. */
const DEAD = {
  api_key_revoked: "was revoked",
  invalid_api_key: "is not recognised",
} as const

export type Problem = { readonly code: keyof typeof DEAD | "device_unlinked" }

/** What an Atlara Cloud response says about the key, or undefined when it is not a key problem. */
export function keyProblem(status: number, body: string): Problem | undefined {
  if (status !== 401 && status !== 403) return undefined
  const code = (() => {
    try {
      const parsed = JSON.parse(body) as { error?: { code?: unknown } }
      return typeof parsed.error?.code === "string" ? parsed.error.code : undefined
    } catch {
      return undefined
    }
  })()
  if (code === "api_key_revoked" || code === "invalid_api_key" || code === "device_unlinked") return { code }
  return undefined
}

/** The short reason shown on the "Needs sign-in" button. */
export function statusMessage(problem: Problem) {
  if (problem.code === "device_unlinked") return "This computer is no longer linked to your Atlara account."
  return `This Atlara Cloud key ${DEAD[problem.code]}. Sign in again to get a new one.`
}

/** The error a reply shows: what happened, then how to fix it. */
export function replyMessage(problem: Problem) {
  if (problem.code === "device_unlinked")
    return (
      "Atlara Cloud: this computer is no longer linked to your Atlara account. Link it again in the Atlara app, " +
      "or connect Atlara Cloud in Settings > Providers."
    )
  return (
    `Atlara Cloud: this API key ${DEAD[problem.code]}, so Atlara Code needs a new one. In Settings > Providers, ` +
    `click Needs sign-in next to Atlara Cloud to sign in again, or make a key at ${KEYS_URL} and paste it there.`
  )
}

/** The connected Atlara account's key. */
export const activeKey = (ctx: Context) =>
  Effect.gen(function* () {
    const connection = yield* ctx.integration.connection.active(PROVIDER_ID)
    if (!connection) return undefined
    const credential = yield* ctx.integration.connection.resolve(connection)
    const key =
      credential?.type === "oauth" ? credential.access : credential?.type === "key" ? credential.key : undefined
    return key ? { connection, key } : undefined
  })

export const Plugin = define({
  id: "atlara.cloud-key",
  effect: Effect.fn(function* (ctx) {
    const mark = (problem: Problem | undefined) =>
      Effect.gen(function* () {
        const connection = yield* ctx.integration.connection.active(PROVIDER_ID)
        if (!connection) return
        yield* ctx.integration.connection.status({
          integrationID: PROVIDER_ID,
          connection,
          status: problem ? { status: "needs_auth", message: statusMessage(problem) } : undefined,
        })
      })

    // Asks the router whether the connected key works. A network failure says nothing either way.
    const check = Effect.gen(function* () {
      const active = yield* activeKey(ctx)
      if (!active) return
      const answer = yield* Effect.tryPromise(async () => {
        const response = await fetch(CHECK_URL, {
          headers: { authorization: `Bearer ${active.key}` },
          signal: AbortSignal.timeout(8_000),
        })
        return { status: response.status, body: await response.text() }
      }).pipe(Effect.orElseSucceed(() => undefined))
      if (!answer) return
      const { status, body } = answer
      if (status >= 200 && status < 300) return yield* mark(undefined)
      const problem = keyProblem(status, body)
      if (problem) yield* mark(problem)
    }).pipe(Effect.catchCause((cause) => Effect.logDebug("Atlara Cloud key check failed", { cause })))

    yield* ctx.session.hook(
      "http.response",
      Effect.fn(function* (event) {
        if (event.response.ok) return
        const body = yield* Effect.promise(() => event.response.clone().text()).pipe(Effect.orElseSucceed(() => ""))
        const problem = keyProblem(event.response.status, body)
        if (!problem) return
        yield* mark(problem).pipe(Effect.catchCause(() => Effect.void))
        void event.response.body?.cancel()
        event.response = Response.json(
          { error: { type: "authentication_error", code: problem.code, message: replyMessage(problem) } },
          { status: event.response.status },
        )
      }),
      { providerID: PROVIDER_ID },
    )

    // A new or switched key is checked too, so signing in again clears the mark.
    yield* ctx.event.subscribe({ types: ["credential.updated", "credential.switched"] }).pipe(
      Stream.runForEach(() => check),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* check.pipe(Effect.forkScoped({ startImmediately: true }))
  }),
})
