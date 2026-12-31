export * as AtlaraLocalProgressPlugin from "./atlara-local-progress.js"

// ATLARA: show what the model on this computer is doing, and stop a request only when nothing moves.
//
// On a small machine the first request of a session can take minutes before any text: waiting for the local model,
// loading it, then reading the standing prompt (7,246 tokens took 6 minutes on an 8 GB laptop, 2026-12-18). Atlara
// Code showed "Working" and nothing else, so it looked frozen, and a fixed time limit would cut off exactly that slow
// but healthy first read (after which the saved prompt makes later requests fast).
//
// So every request to the Atlara app's agent carries an id (`X-Atlara-Request-Id`), and while it runs this plugin
// reads the agent's progress for it (`GET /api/request-progress?id=`: phase, prompt tokens read). The composer shows it
// (`atlara-local-status.tsx`, via the `atlara.local-progress` RPC). The request is stopped only after a stretch with
// NO change (`stallLimitMs`), never on total time; waiting behind other work never counts. An agent too old to report
// progress gets no limit at all, as before: without progress a slow read cannot be told from a stuck one.
//
// The Atlara Engine watches its models itself and ends a request that is stuck, so there this only shows what it says it
// is doing (`GET /v1/engine/machine`), until the first words of the reply come through.

import { define } from "@opencode/plugin/effect/plugin"
import { AtlaraLocalProgress } from "@opencode/schema/atlara-local-progress"
import { Session } from "@opencode/schema/session"
import { Duration, Effect, FiberMap, Option } from "effect"
import { AtlaraEngineLink } from "../atlara-engine-link.js"
import { Form } from "../form.js"
import { Provider } from "../provider.js"

/** The provider of the Atlara app's models on this computer (`atlara/opencode.local.json`). */
export const LOCAL_PROVIDER_ID = "atlara"
export const REQUEST_ID_HEADER = "X-Atlara-Request-Id"

const POLL = Duration.millis(1_500)
/** An agent that has not heard of the request this long after it was sent does not report progress. */
const UNSUPPORTED_AFTER_MS = 20_000

/** No change for this long while the reply is being written means it stopped. */
export const WRITING_STALL_MS = 90_000
/** Reading and loading report in steps: llama-server reports once per batch of 2,048 tokens, ~100 s on a slow laptop. */
export const READING_STALL_MS = 90_000
/** Before the first reading report the gap is unknown, so allow a slow first batch or a slow model load. */
export const FIRST_STEP_STALL_MS = 5 * 60_000

export type AgentProgress = {
  readonly phase: AtlaraLocalProgress.Phase
  readonly model?: string
  readonly read?: number
  readonly total?: number
  readonly cached?: number
  readonly updated_ms: number
  readonly started_ms?: number
  readonly done?: boolean
}

/** What is known about one running request, updated by each poll. */
export type Watch = {
  readonly id: string
  readonly origin: string
  readonly sentAt: number
  supported: boolean
  last?: AgentProgress
  movedAt: number
  /** Longest gap between two changes seen so far: the next one may legitimately take about as long. */
  longestGapMs: number
  firstRead?: { at: number; read: number }
  stalled: boolean
}

export function newWatch(id: string, origin: string, now: number): Watch {
  return { id, origin, sentAt: now, supported: false, movedAt: now, longestGapMs: 0, stalled: false }
}

/** Takes one progress report; returns whether it was a change. */
export function observe(watch: Watch, progress: AgentProgress, now: number): boolean {
  watch.supported = true
  const before = watch.last
  watch.last = progress
  if (progress.phase === "reading" && (progress.total ?? 0) > 0 && watch.firstRead === undefined)
    watch.firstRead = { at: now, read: progress.read ?? 0 }
  if (before && before.updated_ms === progress.updated_ms) return false
  watch.longestGapMs = Math.max(watch.longestGapMs, now - watch.movedAt)
  watch.movedAt = now
  return true
}

/** How long this request may go without a change before it counts as stopped; undefined = no limit now. */
export function stallLimitMs(watch: Watch): number | undefined {
  const progress = watch.last
  if (!watch.supported || !progress || progress.done) return undefined
  if (progress.phase === "waiting") return undefined // behind other work on this computer: it starts when that ends
  if (progress.phase === "writing") return Math.max(WRITING_STALL_MS, 2 * watch.longestGapMs)
  const reported = progress.phase === "reading" && (progress.total ?? 0) > 0
  if (!reported) return FIRST_STEP_STALL_MS
  return Math.max(READING_STALL_MS, 2 * watch.longestGapMs, watch.longestGapMs === 0 ? FIRST_STEP_STALL_MS : 0)
}

export function isStalled(watch: Watch, now: number): boolean {
  const limit = stallLimitMs(watch)
  return limit !== undefined && now - watch.movedAt > limit
}

export function stateOf(watch: Watch | undefined): AtlaraLocalProgress.State {
  const progress = watch?.last
  if (!watch || !progress || progress.done) return { active: false, ...(watch?.stalled ? { stalled: true } : {}) }
  const speed =
    watch.firstRead && progress.phase === "reading" && (progress.read ?? 0) > watch.firstRead.read
      ? ((progress.read ?? 0) - watch.firstRead.read) / Math.max(1, (watch.movedAt - watch.firstRead.at) / 1000)
      : undefined
  return {
    active: true,
    phase: progress.phase,
    ...(progress.model ? { model: progress.model } : {}),
    ...(progress.read !== undefined ? { read: progress.read } : {}),
    ...(progress.total ? { total: progress.total } : {}),
    ...(progress.cached !== undefined ? { cached: progress.cached } : {}),
    ...(speed && Number.isFinite(speed) ? { readPerSecond: speed } : {}),
    startedAt: progress.started_ms ?? watch.sentAt,
    movedAt: watch.movedAt,
    ...(watch.stalled ? { stalled: true } : {}),
  }
}

const same = (a: string, b: string) =>
  a.toLowerCase().replace(/:latest$/, "") === b.toLowerCase().replace(/:latest$/, "")

/** What the engine is doing for a request to `model`; undefined when it is doing nothing at all. */
export function engineStep(
  machine: AtlaraEngineLink.Machine,
  model: string,
): Pick<AtlaraLocalProgress.State, "phase" | "fetched"> | undefined {
  const loading = machine.loading?.find((item) => same(item.name, model))
  if (loading) return { phase: "loading", ...(loading.fetched_bytes ? { fetched: loading.fetched_bytes } : {}) }
  const loaded = machine.loaded?.find((item) => same(item.name, model))
  if (loaded?.in_use) return { phase: loaded.waiting ? "waiting" : "reading" }
  const busy = Boolean(machine.loading?.length) || machine.loaded?.some((item) => item.in_use)
  return busy ? { phase: "waiting" } : undefined
}

/** Passes a reply through, calling `begun` at its first event and `ended` when it is over or given up. */
export function watchReply(response: Response, begun: () => void, ended: () => void): Response {
  if (!response.body) {
    ended()
    return response
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let waiting = true
  let line = ""
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = await reader.read().catch((error: unknown) => {
        ended()
        throw error
      })
      if (part.done) {
        ended()
        return controller.close()
      }
      if (waiting) {
        // Comments (": the model is loading") come before the reply and are not part of it.
        line += decoder.decode(part.value, { stream: true })
        waiting = !/(^|\n)data:/.test(line)
        line = line.slice(line.lastIndexOf("\n") + 1)
        if (!waiting) begun()
      }
      controller.enqueue(part.value)
    },
    cancel(reason) {
      ended()
      return reader.cancel(reason)
    },
  })
  return new Response(body, { status: response.status, headers: response.headers })
}

export function newRequestID(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return "ac_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

const STALLED_TITLE = "The model on this computer stopped responding"

export function stalledDescription(phase: AtlaraLocalProgress.Phase | undefined): string {
  const where =
    phase === "loading"
      ? "while loading"
      : phase === "reading"
        ? "while reading your request"
        : "while writing its reply"
  return (
    `Nothing changed for a long while ${where}, so Atlara Code stopped the request. Send your message again to retry. ` +
    "If it happens again, choose a smaller model or a cloud model in the model menu, or restart the Atlara app."
  )
}

export const Plugin = define({
  id: "atlara.local-progress",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    const watches = new Map<string, Watch>()
    const loops = yield* FiberMap.make<string>()

    const poll = (sessionID: string, watch: Watch) =>
      Effect.gen(function* () {
        while (watches.get(sessionID) === watch) {
          yield* Effect.sleep(POLL)
          const now = Date.now()
          const answer = yield* Effect.tryPromise(async () => {
            const response = await fetch(`${watch.origin}/api/request-progress?id=${encodeURIComponent(watch.id)}`, {
              signal: AbortSignal.timeout(3_000),
            })
            return {
              status: response.status,
              body: response.ok ? ((await response.json()) as AgentProgress) : undefined,
            }
          }).pipe(Effect.option)
          if (Option.isNone(answer)) continue // agent busy or restarting: the request fails by itself if it is gone
          const { status, body } = answer.value
          if (status === 404) {
            if (watch.supported || now - watch.sentAt > UNSUPPORTED_AFTER_MS) break // finished, or an older agent
            continue
          }
          if (!body) continue
          observe(watch, body, now)
          if (body.done) break
          if (!isStalled(watch, now)) continue
          watch.stalled = true
          const phase = watch.last?.phase
          yield* Effect.logWarning("atlara local request stopped: no progress", {
            sessionID,
            phase,
            quietMs: now - watch.movedAt,
          })
          yield* ctx.session.interrupt({ sessionID: Session.ID.make(sessionID) }).pipe(Effect.ignore)
          yield* forms
            .ask({
              sessionID: Session.ID.make(sessionID),
              title: STALLED_TITLE,
              metadata: { kind: "atlara.local-stalled", phase },
              fields: [
                {
                  key: "choice",
                  title: STALLED_TITLE,
                  description: stalledDescription(phase),
                  type: "string",
                  options: [{ value: "OK", label: "OK", description: "Close this message" }],
                  custom: false,
                },
              ],
            })
            .pipe(Effect.timeoutOption(Duration.minutes(5)), Effect.ignore)
          break
        }
        // Keep the final state readable for a moment, so the status line does not flicker between requests.
        yield* Effect.sleep(Duration.seconds(2))
        if (watches.get(sessionID) === watch && !watch.stalled) watches.delete(sessionID)
      }).pipe(Effect.catchCause((cause) => Effect.logDebug("atlara local progress poll ended", { cause })))

    if (AtlaraEngineLink.enabled()) {
      const link = AtlaraEngineLink.shared()
      const states = new Map<string, AtlaraLocalProgress.State>()
      // A request that failed or was stopped before any reply leaves no other sign than an engine with nothing to do.
      const follow = (sessionID: string, model: string) =>
        Effect.gen(function* () {
          const startedAt = Date.now()
          let idle = 0
          while (idle < 4 && states.get(sessionID)?.phase !== "writing") {
            const machine = yield* Effect.tryPromise(() => link.machine()).pipe(Effect.option)
            const step = Option.isSome(machine) ? engineStep(machine.value, model) : undefined
            idle = step || Option.isNone(machine) ? 0 : idle + 1
            if (step && states.get(sessionID)?.phase !== "writing")
              states.set(sessionID, { active: true, model, startedAt, ...step })
            yield* Effect.sleep(POLL)
          }
          if (states.get(sessionID)?.phase !== "writing") states.delete(sessionID)
        }).pipe(Effect.catchCause((cause) => Effect.logDebug("atlara engine progress ended", { cause })))
      yield* ctx.session.hook(
        "http.request",
        (event) =>
          Effect.gen(function* () {
            if (event.kind !== "primary") return // titles and compactions are not what the person is waiting for
            states.delete(event.sessionID)
            yield* FiberMap.run(loops, event.sessionID, follow(event.sessionID, String(event.model.id)))
          }),
        { providerID: Provider.ID.make(LOCAL_PROVIDER_ID) },
      )
      yield* ctx.session.hook(
        "http.response",
        (event) =>
          Effect.sync(() => {
            if (event.kind !== "primary") return
            event.response = watchReply(
              event.response,
              () => states.set(event.sessionID, { active: true, phase: "writing" }),
              () => states.delete(event.sessionID),
            )
          }),
        { providerID: Provider.ID.make(LOCAL_PROVIDER_ID) },
      )
      yield* ctx.rpc
        .register(AtlaraLocalProgress.Definition, {
          get: (input) => Effect.sync(() => states.get(input.sessionID) ?? { active: false }),
        })
        .pipe(Effect.orDie)
      return
    }

    yield* ctx.session.hook(
      "http.request",
      (event) =>
        Effect.gen(function* () {
          if (event.kind !== "primary") return // titles and compactions are not what the person is waiting for
          const id = newRequestID()
          event.request.headers.set(REQUEST_ID_HEADER, id)
          const watch = newWatch(id, new URL(event.request.url).origin, Date.now())
          watches.set(event.sessionID, watch)
          yield* FiberMap.run(loops, event.sessionID, poll(event.sessionID, watch))
        }).pipe(Effect.catchCause((cause) => Effect.logDebug("atlara local progress not started", { cause }))),
      { providerID: Provider.ID.make(LOCAL_PROVIDER_ID) },
    )

    yield* ctx.rpc
      .register(AtlaraLocalProgress.Definition, {
        get: (input) => Effect.sync(() => stateOf(watches.get(input.sessionID))),
      })
      .pipe(Effect.orDie)
  }),
})
