export * as AtlaraKeepWarmPlugin from "./atlara-keep-warm.js"

// ATLARA: keep one Session's prompt cache warm for a while, when the developer asks (CODE-21). Upstream's `warming`
// plugin (`warming.ts`) does the same for every session, from config only; this is the on-demand version behind the
// composer's cache chip, and it sends its pings the same way (`ctx.session.generate` with a keep-alive prompt), so the
// cached prefix is read again at the cache price and its lifetime restarts.
//
// - It never starts by itself, and it stops at the time the developer chose, when the Session is deleted, or after a
//   ping that wrote more than it read (the cache was already gone, so more pings would only pay to rebuild it).
// - A real request restarts the clock, so a ping is sent only after a quiet stretch, and never while a request runs.

import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { AtlaraKeepWarm } from "@opencode/schema/atlara-keep-warm"
import { Session } from "@opencode/schema/session"
import { cacheLifetimeMs } from "@opencode/util/atlara-cache-state"
import { Duration, Effect, FiberMap, Stream } from "effect"

/** How long a developer can ask for; longer than this is better served by sending the next message. */
export const MAX_MINUTES = 60
/** Sent this long before the cache would expire, so a slow ping still lands in time. */
export const MARGIN_MS = 45_000
/** The same keep-alive prompt as upstream's warming, so either plugin recognises the other's pings. */
export const PROMPT = "This is a keep-alive request. Do not perform any work or use tools. Reply with exactly: OK"

/** When the next ping is due (epoch ms). */
export const dueAt = (lastRead: number, lifetime: number) => lastRead + lifetime - MARGIN_MS

/** Whether a ping kept the cache (read at least what it wrote). Providers that report no cache usage count as kept. */
export const kept = (tokens: { readonly cache: { readonly read: number; readonly write: number } }) =>
  tokens.cache.read >= tokens.cache.write

/** The minutes asked for, kept within 1..MAX_MINUTES. */
export const clampMinutes = (minutes: number) =>
  Number.isFinite(minutes) ? Math.min(MAX_MINUTES, Math.max(1, Math.round(minutes))) : 1

function isPing(event: SessionHooks["context"]) {
  const message = event.messages.at(-1)
  if (message?.role !== "user" || message.content.length !== 1) return false
  const part = message.content[0]
  return part?.type === "text" && part.text === PROMPT
}

type Running = { until: number; refreshes: number }

export const Plugin = define({
  id: "atlara.keep-warm",
  effect: Effect.fn(function* (ctx) {
    const lifetime = cacheLifetimeMs(undefined)
    /** When each Session last sent a request or ping (epoch ms): when its cache's lifetime started. */
    const lastSent = new Map<string, number>()
    /** Sessions with a request in flight; a ping would compete with it. */
    const busy = new Set<string>()
    const running = new Map<string, Running>()
    const loops = yield* FiberMap.make<string>()

    const state = (sessionID: string): AtlaraKeepWarm.State => {
      const now = Date.now()
      const sent = lastSent.get(sessionID)
      const run = running.get(sessionID)
      return {
        available: sent !== undefined && now - sent < lifetime,
        ...(run ? { until: run.until } : {}),
        ...(sent !== undefined ? { warmUntil: sent + lifetime } : {}),
        refreshes: run?.refreshes ?? 0,
      }
    }

    const loop = (sessionID: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        while (true) {
          const run = running.get(sessionID)
          const sent = lastSent.get(sessionID)
          if (!run || sent === undefined) return
          const now = Date.now()
          if (now >= run.until || now >= sent + lifetime) break
          const wait = Math.min(dueAt(sent, lifetime), run.until) - now
          if (wait > 0 || busy.has(sessionID)) {
            yield* Effect.sleep(Duration.millis(Math.max(wait, 1_000)))
            continue // a real request may have moved the clock while this slept
          }
          lastSent.set(sessionID, Date.now())
          const result = yield* ctx.session.generate({ sessionID: Session.ID.make(sessionID), prompt: PROMPT }).pipe(
            // A failure ends keep-warm; an interrupt (Stop) still interrupts.
            Effect.catch((error) =>
              Effect.logWarning("atlara keep-warm: ping failed", { sessionID, error: String(error) }).pipe(
                Effect.as(undefined),
              ),
            ),
          )
          if (!result || !kept(result.tokens)) break
          run.refreshes += 1
        }
        running.delete(sessionID)
      })

    const stop = (sessionID: string) =>
      Effect.sync(() => running.delete(sessionID)).pipe(Effect.andThen(FiberMap.remove(loops, sessionID)))

    // A real request (a turn or a compaction) restarts the cache's clock and is in flight until its end event.
    const track = (event: SessionHooks["context"]) =>
      Effect.sync(() => {
        if (isPing(event)) return
        lastSent.set(event.sessionID, Date.now())
        busy.add(event.sessionID)
      })
    yield* ctx.session.hook("context", track)
    yield* ctx.session.hook("compaction", track)

    yield* ctx.event
      .subscribe({
        types: [
          "session.step.streamed",
          "session.step.failed",
          "session.compaction.ended",
          "session.compaction.failed",
          "session.execution.succeeded",
          "session.execution.failed",
          "session.execution.interrupted",
          "session.deleted",
        ],
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            const sessionID = event.data.sessionID
            busy.delete(sessionID)
            if (event.type !== "session.deleted") return
            lastSent.delete(sessionID)
            yield* stop(sessionID)
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

    yield* ctx.rpc
      .register(AtlaraKeepWarm.Definition, {
        get: (input) => Effect.sync(() => state(input.sessionID)),
        start: (input) =>
          Effect.gen(function* () {
            if (!state(input.sessionID).available) return state(input.sessionID)
            running.set(input.sessionID, { until: Date.now() + clampMinutes(input.minutes) * 60_000, refreshes: 0 })
            yield* FiberMap.run(loops, input.sessionID, loop(input.sessionID))
            return state(input.sessionID)
          }),
        stop: (input) => stop(input.sessionID).pipe(Effect.andThen(Effect.sync(() => state(input.sessionID)))),
      })
      .pipe(Effect.orDie)
  }),
})
