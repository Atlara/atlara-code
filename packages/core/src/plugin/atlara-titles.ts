export * as AtlaraTitlesPlugin from "./atlara-titles.js"

// ATLARA: every session gets a name, with local and cloud models alike.
//
// OpenCode names a session with a small separate request (the first message, one line back) that starts with the
// first reply. The Atlara profile used to switch it off: on a local runtime that keeps one conversation cached, a
// request running beside the conversation can push it out of the cache, so the next message re-reads all of it.
// Every session then stayed "New session" (tester feedback, 2026-11-30).
//
// Now titles are on for every model:
//   - cloud models: OpenCode's own title request, unchanged;
//   - models on this computer: the session is named from the first message at once (no request), and when the
//     first reply has finished, the same model writes a short title in the background, which replaces that name
//     unless the person renamed the session meanwhile;
//   - any model: a session still unnamed after its first reply takes its first message as its name.

import { define } from "@opencode/plugin/effect/plugin"
import type { Model } from "@opencode/schema/model"
import { isExactRootFallback } from "@opencode/util/session-title-fallback"
import { DateTime, Effect, FiberMap } from "effect"
import { LOCAL_PROVIDERS } from "./atlara-local-tools.js"

const NAME_LENGTH = 60
const TITLE_INPUT = 2_000
// Sessions tracked in memory at most; the oldest are forgotten first (a forgotten one is at worst named twice).
const MAX_TRACKED = 500

/** Adds to a set that keeps at most MAX_TRACKED entries, dropping the oldest. */
export function remember(set: Set<string>, key: string, max = MAX_TRACKED): void {
  set.delete(key)
  set.add(key)
  for (const old of set) {
    if (set.size <= max) break
    set.delete(old)
  }
}

/** A name from the person's first message: its first meaningful line, cut at a word, at most NAME_LENGTH. */
export function nameFromMessage(text: string, max = NAME_LENGTH): string {
  const line =
    text
      .replace(/```[\s\S]*?```/gu, " ")
      .split("\n")
      .map((value) =>
        value
          .replace(/^[#>*\-\s]+/u, "")
          .replace(/[`*_]/gu, "")
          .replace(/\s+/gu, " ")
          .trim(),
      )
      .find((value) => value.length > 0) ?? ""
  if (line.length <= max) return line
  const cut = line.slice(0, max - 1)
  const space = cut.lastIndexOf(" ")
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** A model's title reply, cleaned: no reasoning block, label, quotes or trailing full stop; one line. */
export function cleanTitle(reply: string, max = NAME_LENGTH): string | undefined {
  const line = reply
    .replace(/<think>[\s\S]*?<\/think>/giu, "")
    .split("\n")
    .map((value) => value.trim())
    .find((value) => value.length > 0)
  if (!line) return undefined
  const title = line
    .replace(/^(title|session title)\s*:\s*/iu, "")
    .replace(/^["'`*]+|["'`*]+$/gu, "")
    .replace(/\.$/u, "")
    .trim()
  if (!title) return undefined
  return title.length <= max ? title : nameFromMessage(title, max)
}

/** The request for a title, given the first message (cut to TITLE_INPUT characters). */
export function titlePrompt(message: string): string {
  return [
    "Write a short title, 3 to 7 words, for a coding conversation that starts with the message below.",
    "Name the task, not the person. Reply with only the title, no quotes.",
    "",
    "<message>",
    message.slice(0, TITLE_INPUT),
    "</message>",
  ].join("\n")
}

/** The person's message inside OpenCode's title request ("<message>…</message>"), or the whole text. */
export function messageFromTitleRequest(text: string): string {
  return /<message>\n?([\s\S]*?)\n?<\/message>/u.exec(text)?.[1] ?? text
}

const userText = (messages: ReadonlyArray<unknown>): string => {
  for (const message of messages) {
    if (typeof message !== "object" || message === null) continue
    const content = (message as { content?: unknown }).content
    if (typeof content === "string") return content
    if (Array.isArray(content))
      for (const part of content)
        if (typeof part === "object" && part !== null && typeof (part as { text?: unknown }).text === "string")
          return (part as { text: string }).text
  }
  return ""
}

export const Plugin = define({
  id: "atlara.titles",
  effect: Effect.fn(function* (ctx) {
    // Sessions named from their first message that still wait for the model's title.
    const waiting = new Map<string, { readonly name: string; readonly message: string; readonly model: Model.Ref }>()
    // Sessions whose first reply has been seen (so the fallback runs once).
    const seen = new Set<string>()
    const running = yield* FiberMap.make<string>()

    yield* ctx.session.hook("title", (event) =>
      Effect.sync(() => {
        if (!LOCAL_PROVIDERS.has(String(event.model.providerID))) return
        const message = messageFromTitleRequest(userText(event.messages))
        const name = nameFromMessage(message)
        if (!name) return
        // No request now: the conversation keeps the runtime to itself until the first reply is done.
        event.result = name
        waiting.set(String(event.sessionID), { name, message: message.slice(0, TITLE_INPUT), model: event.model })
        // A session that never goes idle (an error, a shutdown) must not keep its entry forever.
        for (const key of waiting.keys()) {
          if (waiting.size <= MAX_TRACKED) break
          waiting.delete(key)
        }
      }),
    )

    const isUnnamed = (session: { readonly title?: string; readonly time: { readonly created: DateTime.Utc } }) =>
      !session.title ||
      isExactRootFallback({ title: session.title, time: { created: DateTime.toEpochMillis(session.time.created) } })

    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (event.background.length > 0) return
        const sessionID = String(event.sessionID)
        const pending = waiting.get(sessionID)
        if (pending) {
          waiting.delete(sessionID)
          remember(seen, sessionID)
          yield* FiberMap.run(
            running,
            sessionID,
            Effect.gen(function* () {
              const reply = yield* ctx.generate.text({ prompt: titlePrompt(pending.message), model: pending.model })
              const title = cleanTitle(reply.text)
              if (!title) return
              const session = yield* ctx.session.get({ sessionID: event.sessionID })
              // The person renamed it, or something else did: keep that.
              if (session.title !== pending.name) return
              yield* ctx.session.update({ sessionID: event.sessionID, title })
            }).pipe(Effect.catchCause((cause) => Effect.logWarning("atlara title failed", { sessionID, cause }))),
          )
          return
        }
        if (seen.has(sessionID)) return
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        if (session.parentID || !isUnnamed(session)) return remember(seen, sessionID)
        const messages = yield* ctx.session.context({ sessionID: event.sessionID })
        const first = messages.find((message) => message.type === "user")
        // Idle before any message: check again next time.
        if (!first) return
        remember(seen, sessionID)
        const name = "text" in first && typeof first.text === "string" ? nameFromMessage(first.text) : ""
        if (name) yield* ctx.session.update({ sessionID: event.sessionID, title: name })
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("atlara title check failed", { cause }))),
    )
  }),
})
