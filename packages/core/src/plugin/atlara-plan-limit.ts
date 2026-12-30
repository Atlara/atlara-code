export * as AtlaraPlanLimitPlugin from "./atlara-plan-limit.js"

// ATLARA: continue past a plan's limit. When a ChatGPT or Claude plan runs out in the middle of a task, the Session
// can go on with a model on this computer, with Atlara Cloud, or by itself once the plan is back.
//
// - The run has already failed when this hears of it, so nothing is lost: going on selects the other model and admits a
//   note that tells it to pick the task up where it stopped. The developer's message is not sent again.
// - Atlara Cloud costs credits, so it is used only on a choice: this time, or the preference the developer set.
// - The Session never moves back by itself. Once the plan is back, clients offer it.
// - Waiting survives a restart, but only runs while Atlara Code does, and a new message from the developer ends it.
// - Helper sessions never ask: their parent runs on the same plan and stops too.

import { define } from "@opencode/plugin/effect/plugin"
import { AtlaraPlanLimit } from "@opencode/schema/atlara-plan-limit"
import { Model } from "@opencode/schema/model"
import { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { credits, rebuildUSD } from "@opencode/util/atlara-cache-state"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { Clock, Duration, Effect, FiberMap, Option, Schema, Semaphore, Stream } from "effect"
import { LocationLifecycle } from "../location-lifecycle.js"
import { Provider } from "../provider.js"
import { priceFrom } from "./atlara-cache.js"
import { PROVIDER_ID as CLOUD_PROVIDER_ID } from "./atlara-cloud.js"
import { exploreModel, fetchRoles, PROVIDER_ID as LOCAL_PROVIDER_ID } from "./atlara-local-explore.js"

const PREFIX = "session:"
const PREFERENCE = "preference"
/** Marks the note in the timeline, which draws it as a divider. */
export const SOURCE = "atlara.plan-limit"
/** Go on a little after the plan's reset time, so a clock that runs ahead does not ask too early. */
const GRACE_MS = 5_000
/** The wait looks at the clock this often: one long sleep would overrun when the computer sleeps. */
const CHECK = Duration.seconds(30)
/** A plan that runs out again this soon after a wait gave a wrong reset time, so ask instead of waiting in a loop. */
const TOO_SOON_MS = 2 * 60_000

const PLANS: Readonly<Record<string, AtlaraPlanLimit.Plan>> = {
  "provider.chatgpt-limit": "chatgpt",
  "provider.claude-limit": "claude",
}
const NAMES: Readonly<Record<AtlaraPlanLimit.Plan, string>> = { chatgpt: "ChatGPT", claude: "Claude" }

const Stored = Schema.Struct({
  plan: AtlaraPlanLimit.Plan,
  phase: AtlaraPlanLimit.State.fields.phase,
  resetsAt: AtlaraPlanLimit.State.fields.resetsAt,
  on: AtlaraPlanLimit.State.fields.on,
  /** When the plan ran out; tells one limit from the next. */
  at: Schema.Number,
  /** The plan's model, to go back to. */
  from: Model.Ref,
  /** The model the Session went on with. */
  to: Schema.optional(Model.Ref),
})
type Stored = typeof Stored.Type
const decodeStored = Schema.decodeUnknownOption(Stored)
const encodeStored = Schema.encodeSync(Schema.toCodecJson(Stored))
const decodePreference = Schema.decodeUnknownOption(AtlaraPlanLimit.ChosenPreference)
const decodeTodos = Schema.decodeUnknownOption(
  Schema.Struct({ todos: Schema.Array(Schema.Struct({ status: Schema.String })) }),
)

/** Every open project runs this plugin on the same stored preference, so they take turns to change it. */
const preferenceLock = Semaphore.makeUnsafe(1)

const sameModel = (a: Model.Ref, b: Model.Ref) => a.providerID === b.providerID && a.id === b.id

/** "4:10 PM" today, with the date on any other day. */
export function clock(at: number, now: number): string {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString()
  return new Intl.DateTimeFormat(
    undefined,
    sameDay ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
  ).format(at)
}

/** What was done since the developer's last message: files changed, and to-dos still open. */
export function progress(messages: ReadonlyArray<SessionMessage.Info>): { files: number; steps: number } {
  const turn = messages.slice(messages.findLastIndex((message) => message.type === "user") + 1)
  const replies = turn.flatMap((message) => (message.type === "assistant" ? [message] : []))
  const todos = replies
    .flatMap((message) => message.content)
    .findLast(
      (part) => part.type === "tool" && part.name.toLowerCase() === "todowrite" && part.state.status === "completed",
    )
  const listed = todos?.type === "tool" ? Option.getOrUndefined(decodeTodos(todos.state.input))?.todos : undefined
  return {
    files: new Set(replies.flatMap((message) => message.snapshot?.files ?? [])).size,
    steps: listed?.filter((todo) => todo.status === "pending" || todo.status === "in_progress").length ?? 0,
  }
}

/** About how many tokens the conversation holds: the last measured reply, else a guess from its length. */
export function conversationTokens(messages: ReadonlyArray<SessionMessage.Info>): number {
  const measured = messages.findLast((message) => message.type === "assistant" && message.tokens !== undefined)
  const tokens = measured?.type === "assistant" ? measured.tokens : undefined
  const used = tokens ? tokens.input + tokens.output + tokens.cache.read + tokens.cache.write : 0
  return used > 0 ? used : Math.ceil(JSON.stringify(messages).length / 4)
}

/**
 * Roughly what Atlara Cloud charges to read the conversation once. Auto picks the model per request, so there is no
 * price to look up beforehand. A price above most of its models stands in for it: better too high than too low.
 */
export function catchUpCredits(tokens: number, models: ReadonlyArray<Model.Info>): number | undefined {
  const prices = models
    .filter((model) => model.providerID === CLOUD_PROVIDER_ID)
    .flatMap((model) => priceFrom(model) ?? [])
    .toSorted((a, b) => a.input - b.input)
  const high = prices[Math.floor(prices.length * 0.75)]
  return high && credits(rebuildUSD(tokens, high))
}

const continuation = (plan: AtlaraPlanLimit.Plan) =>
  [
    `The previous reply stopped because the ${NAMES[plan]} plan reached its usage limit, not because of a problem with the work.`,
    "Continue the task from where it stopped. Files already changed are saved: read a file's current content before you edit it again, and do not redo finished steps.",
  ].join("\n")

export const Plugin = define({
  id: "atlara.plan-limit",
  effect: Effect.fn(function* (ctx) {
    const lifecycle = yield* LocationLifecycle.Service
    const waits = yield* FiberMap.make<string>()
    /** When each Session last went on after a wait (epoch ms). */
    const resumed = new Map<string, number>()
    /** The models Atlara chose for this computer, as it last said. */
    let roles: unknown

    const read = (sessionID: string) =>
      ctx.storage.get(PREFIX + sessionID).pipe(Effect.map((value) => Option.getOrUndefined(decodeStored(value))))
    const preference = ctx.storage
      .get(PREFERENCE)
      .pipe(
        Effect.map((value) =>
          Option.getOrElse(
            decodePreference(value),
            (): AtlaraPlanLimit.ChosenPreference => ({ preference: "ask", at: 0 }),
          ),
        ),
      )

    // The coding model Atlara chose for this computer, if Atlara Code offers it.
    const localModel = Effect.gen(function* () {
      const models = (yield* ctx.model.list()).data.filter((model) => model.providerID === LOCAL_PROVIDER_ID)
      if (models.length === 0) return undefined
      // The Atlara app can be slow to answer on a busy computer, which must not make the choice go away.
      roles = yield* Effect.tryPromise(fetchRoles).pipe(
        Effect.retry({ times: 2 }),
        Effect.orElseSucceed(() => roles),
      )
      const id = exploreModel(
        roles,
        models.map((model) => model.id),
      )
      return models.find((model) => model.id === id)
    }).pipe(Effect.orElseSucceed(() => undefined))

    const cloudConnected = Effect.gen(function* () {
      if (DeviceCredential.key()) return true
      return (yield* ctx.integration.connection.active(CLOUD_PROVIDER_ID)) !== undefined
    }).pipe(Effect.orElseSucceed(() => false))

    const view = Effect.fn("AtlaraPlanLimit.view")(function* (sessionID: string) {
      const stored = yield* read(sessionID)
      if (!stored) return null
      const base = {
        plan: stored.plan,
        phase: stored.phase,
        ...(stored.resetsAt === undefined ? {} : { resetsAt: stored.resetsAt }),
        ...(stored.on === undefined ? {} : { on: stored.on }),
      }
      if (stored.phase !== "asking") return { ...base, files: 0, steps: 0 } satisfies AtlaraPlanLimit.State
      const messages = yield* ctx.session.context({ sessionID: Session.ID.make(sessionID) })
      const tokens = conversationTokens(messages)
      const local = yield* localModel
      const estimate = (yield* cloudConnected)
        ? { credits: catchUpCredits(tokens, (yield* ctx.model.list()).data) }
        : undefined
      return {
        ...base,
        ...progress(messages),
        ...(local
          ? { computer: { model: local.name, fits: tokens <= local.limit.context - (local.limit.output ?? 0) } }
          : {}),
        ...(estimate ? { cloud: estimate.credits === undefined ? {} : { credits: estimate.credits } } : {}),
      } satisfies AtlaraPlanLimit.State
    })

    /** Tells clients a Session's state changed; set once the RPC below is registered. */
    let publish: (sessionID: string) => Effect.Effect<void, unknown> = () => Effect.void
    const write = Effect.fn("AtlaraPlanLimit.write")(function* (sessionID: string, stored: Stored | undefined) {
      yield* stored ? ctx.storage.set(PREFIX + sessionID, encodeStored(stored)) : ctx.storage.remove(PREFIX + sessionID)
      yield* publish(sessionID).pipe(
        Effect.catchCause((cause) => Effect.logWarning("plan limit change not published", { sessionID, cause })),
      )
    })

    // The state is written first: the run this starts must find the Session already moved on, not still asking.
    const goOn = Effect.fn("AtlaraPlanLimit.goOn")(function* (
      sessionID: Session.ID,
      stored: Stored,
      to: Model.Ref,
      on: NonNullable<Stored["on"]>,
    ) {
      const now = yield* Clock.currentTimeMillis
      const where = { computer: "on this computer", cloud: "with Atlara Cloud", other: "with another model" }[on]
      const paused =
        stored.resetsAt !== undefined && stored.resetsAt > now
          ? `${NAMES[stored.plan]} is paused until ${clock(stored.resetsAt, now)}.`
          : `${NAMES[stored.plan]} has reached its limit.`
      yield* write(sessionID, { ...stored, phase: "continued", on, to })
      yield* ctx.session.switchModel({ sessionID, model: to }).pipe(
        Effect.andThen(
          ctx.session.synthetic({
            sessionID,
            text: continuation(stored.plan),
            description: `${paused} Continuing ${where}.`,
            metadata: { source: SOURCE },
          }),
        ),
        // Nothing went on, so ask again.
        Effect.onError(() => write(sessionID, { ...stored, phase: "asking" }).pipe(Effect.ignore)),
      )
    })

    const wait = (sessionID: Session.ID, stored: Stored, resetsAt: number) =>
      FiberMap.run(
        waits,
        sessionID,
        Effect.gen(function* () {
          // An idle project is unloaded after a while, which would end the wait.
          yield* lifecycle.retain
          while ((yield* Clock.currentTimeMillis) < resetsAt + GRACE_MS) yield* Effect.sleep(CHECK)
          const latest = yield* read(sessionID)
          if (latest?.phase !== "waiting" || latest.at !== stored.at) return
          resumed.set(sessionID, yield* Clock.currentTimeMillis)
          // The wait is forgotten only once the task goes on; if it cannot, ask.
          yield* ctx.session
            .synthetic({
              sessionID,
              text: continuation(stored.plan),
              description: `${NAMES[stored.plan]} is back. Carrying on.`,
              metadata: { source: SOURCE },
            })
            .pipe(Effect.tapCause(() => write(sessionID, { ...latest, phase: "asking" }).pipe(Effect.ignore)))
          yield* write(sessionID, undefined)
        }).pipe(
          Effect.scoped,
          Effect.catchCause((cause) =>
            Effect.logWarning("could not carry on after a plan limit", { sessionID, cause }),
          ),
        ),
      )

    /** False when the choice is not available here, so the developer is asked. */
    const carryOut = Effect.fn("AtlaraPlanLimit.carryOut")(function* (
      sessionID: Session.ID,
      stored: Stored,
      choice: AtlaraPlanLimit.Choice,
    ) {
      if (choice === "wait") {
        if (stored.resetsAt === undefined) return false
        yield* write(sessionID, { ...stored, phase: "waiting" })
        yield* wait(sessionID, stored, stored.resetsAt)
        return true
      }
      if (choice === "cloud") {
        if (!(yield* cloudConnected)) return false
        const auto = Model.Ref.make({ providerID: Provider.ID.make(CLOUD_PROVIDER_ID), id: Model.ID.make("auto") })
        yield* goOn(sessionID, stored, auto, "cloud")
        return true
      }
      const local = yield* localModel
      if (!local) return false
      yield* goOn(sessionID, stored, Model.Ref.make({ providerID: local.providerID, id: local.id }), "computer")
      return true
    })

    const rpc = yield* ctx.rpc
      .register(AtlaraPlanLimit.Definition, {
        get: (input) => view(input.sessionID).pipe(Effect.orDie),
        choose: (input) =>
          Effect.gen(function* () {
            const stored = yield* read(input.sessionID)
            if (stored?.phase !== "asking") return yield* view(input.sessionID)
            yield* carryOut(Session.ID.make(input.sessionID), stored, input.choice)
            return yield* view(input.sessionID)
          }).pipe(Effect.orDie),
        pick: (input) =>
          Effect.gen(function* () {
            const stored = yield* read(input.sessionID)
            const model = Model.Ref.make({
              providerID: Provider.ID.make(input.providerID),
              id: Model.ID.make(input.modelID),
            })
            if (stored?.phase === "asking" && !sameModel(model, stored.from)) {
              const on =
                input.providerID === LOCAL_PROVIDER_ID
                  ? "computer"
                  : input.providerID === CLOUD_PROVIDER_ID
                    ? "cloud"
                    : "other"
              yield* goOn(Session.ID.make(input.sessionID), stored, model, on)
            }
            return yield* view(input.sessionID)
          }).pipe(Effect.orDie),
        reopen: (input) =>
          Effect.gen(function* () {
            const stored = yield* read(input.sessionID)
            if (stored?.phase === "waiting") {
              yield* FiberMap.remove(waits, input.sessionID)
              yield* write(input.sessionID, { ...stored, phase: "asking" })
            }
            return yield* view(input.sessionID)
          }).pipe(Effect.orDie),
        back: (input) =>
          Effect.gen(function* () {
            const stored = yield* read(input.sessionID)
            if (stored?.phase !== "continued") return yield* view(input.sessionID)
            yield* write(input.sessionID, undefined)
            yield* ctx.session.switchModel({ sessionID: Session.ID.make(input.sessionID), model: stored.from })
            return null
          }).pipe(Effect.orDie),
        dismiss: (input) =>
          FiberMap.remove(waits, input.sessionID).pipe(
            Effect.andThen(write(input.sessionID, undefined)),
            Effect.as(null),
          ),
        syncPreference: (input) =>
          Effect.gen(function* () {
            const current = yield* preference
            if (input.at <= current.at) return current
            yield* ctx.storage.set(PREFERENCE, { preference: input.preference, at: input.at })
            return input
          }).pipe(preferenceLock.withPermits(1)),
      })
      .pipe(Effect.orDie)
    publish = (sessionID) => rpc.events.emit("changed", { sessionID })

    const limited = Effect.fn("AtlaraPlanLimit.limited")(function* (
      sessionID: Session.ID,
      plan: AtlaraPlanLimit.Plan,
      retryAfterMs: number | undefined,
    ) {
      const session = yield* ctx.session.get({ sessionID })
      if (session.parentID !== undefined) return
      const last = (yield* ctx.session.context({ sessionID })).findLast((message) => message.type === "assistant")
      const from = session.model ?? (last?.type === "assistant" ? last.model : undefined)
      if (!from) return
      const now = yield* Clock.currentTimeMillis
      // Something else woke the Session during a wait, such as a finished helper: the wait stands.
      const current = yield* read(sessionID)
      const waiting = current?.phase === "waiting" ? current : undefined
      const resetsAt = retryAfterMs === undefined ? waiting?.resetsAt : now + retryAfterMs
      const stored: Stored = {
        plan,
        phase: "asking",
        at: now,
        from,
        ...(resetsAt === undefined ? {} : { resetsAt }),
      }
      if (waiting && (yield* carryOut(sessionID, stored, "wait"))) return
      const chosen = (yield* preference).preference
      const looping = chosen === "wait" && now - (resumed.get(sessionID) ?? -Infinity) < TOO_SOON_MS
      if (chosen !== "ask" && !looping && (yield* carryOut(sessionID, stored, chosen))) return
      yield* write(sessionID, stored)
    })

    // Asking the same plan again before it is back only delays the choice.
    yield* ctx.session.hook("retry", (event) =>
      Effect.sync(() => {
        if (PLANS[event.error.type]) event.decision = { retry: false }
      }),
    )

    yield* ctx.event
      .subscribe({
        types: [
          "session.inbox.enqueued",
          "session.execution.started",
          "session.execution.succeeded",
          "session.execution.failed",
          "session.model.selected",
          "session.deleted",
        ],
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            const sessionID = event.data.sessionID
            if (event.type === "session.execution.failed") {
              const plan = PLANS[event.data.error.type]
              if (plan) yield* limited(sessionID, plan, event.data.error.retryAfterMs)
              return
            }
            const stored = yield* read(sessionID)
            if (!stored) return
            // The developer moved the Session themselves, so there is nothing left to offer or to wait for. While it
            // asks, the model they pick is an answer (`pick`).
            if (event.type === "session.model.selected") {
              const expected = stored.phase === "waiting" ? stored.from : stored.to
              if (stored.phase === "asking" || (expected && sameModel(event.data.model, expected))) return
            }
            // The developer's message answers the question and ends a wait, and a finished run shows the plan works.
            // A run that something else started, such as a helper reporting back, leaves the wait alone.
            if (
              event.type === "session.inbox.enqueued" &&
              (event.data.item.type !== "user" || stored.phase === "continued")
            )
              return
            if (event.type === "session.execution.started" && stored.phase !== "asking") return
            if (event.type === "session.execution.succeeded" && stored.phase === "continued") return
            yield* FiberMap.remove(waits, sessionID)
            yield* write(sessionID, undefined)
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("plan limit check failed", { sessionID: event.data.sessionID, cause }),
            ),
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

    // Waits of this project left by an earlier process go on; what is left of deleted Sessions goes.
    yield* Effect.gen(function* () {
      let after: string | undefined
      do {
        const page = yield* ctx.storage.scan({ prefix: PREFIX, after, limit: 100 })
        for (const entry of page.entries) {
          const session = yield* ctx.session
            .get({ sessionID: Session.ID.make(entry.key.slice(PREFIX.length)) })
            .pipe(Effect.option)
          if (Option.isNone(session)) {
            yield* ctx.storage.remove(entry.key)
            continue
          }
          const stored = Option.getOrUndefined(decodeStored(entry.value))
          if (stored?.phase !== "waiting" || stored.resetsAt === undefined) continue
          if (session.value.location.directory !== ctx.location.directory) continue
          yield* wait(session.value.id, stored, stored.resetsAt)
        }
        after = page.next
      } while (after !== undefined)
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("could not restore plan waits", { cause })),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
