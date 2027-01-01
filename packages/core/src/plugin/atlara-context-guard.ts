export * as AtlaraContextGuardPlugin from "./atlara-context-guard.js"

// ATLARA: the local model guard. Two parts:
//
// 1. Each local model gets its real context window. Atlara sizes every model's window to this machine,
//    but OpenCode did not know it and assumed 200K tokens for "Atlara (this computer)" models, so it never
//    compressed a long conversation and Ollama silently cut off the start of the prompt (the most common
//    complaint about local models in OpenCode). The window comes from the Atlara agent's model list
//    (`context_window`) or, for an older agent, from the `num_ctx` Atlara bakes into each model in Ollama.
//    Where the Atlara Engine runs the models, it says each one's window and `atlara-engine.ts` sets it.
//    With it, OpenCode's own automatic compaction compresses older messages before the window fills.
//
// 2. The developer is told in time. When a conversation on a local model passes 70% of its window (and
//    again at 90%), a short form says how full it is, that Atlara will compress automatically, and offers:
//    keep going, compress now, switch to a larger installed model, or Atlara Cloud when a key is connected.

import { define } from "@opencode/plugin/effect/plugin"
import { Model } from "@opencode/schema/model"
import type { Session } from "@opencode/schema/session"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { Effect, FiberMap } from "effect"
import { AtlaraEngineLink } from "../atlara-engine-link.js"
import { Form } from "../form.js"
import { Provider } from "../provider.js"

export const PROVIDER_ID = "atlara"
const CLOUD_PROVIDER_ID = "atlara-cloud"
const AGENT_MODELS = "http://127.0.0.1:27734/v1/models"
const OLLAMA_SHOW = "http://127.0.0.1:11434/api/show"

/** Share of the window at which the developer is told; the second level is told once more. */
export const LEVELS = [0.7, 0.9] as const
/** Below this the conversation counts as fresh again (after compaction), so the warnings re-arm. */
export const REARM_BELOW = 0.5
/** The agent caps a request that names no limit at 8192 tokens. */
const MAX_OUTPUT = 8192

export const KEEP = "Keep going"
export const COMPRESS = "Compress now"
export const SWITCH_PREFIX = "Switch to "
export const CLOUD = "Use Atlara in the cloud (auto)"

/** `num_ctx` from Ollama's /api/show `parameters` text, or undefined. */
export function parseNumCtx(parameters: string | undefined): number | undefined {
  const match = parameters?.match(/^\s*num_ctx\s+(\d+)\s*$/m)
  const value = match ? Number(match[1]) : NaN
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/** The output limit to set for a window: room for the reply without starving the prompt. */
export function outputLimit(window: number, current: number | undefined): number {
  const cap = Math.min(MAX_OUTPUT, Math.max(1024, Math.floor(window / 4)))
  return current !== undefined && current > 0 ? Math.min(current, cap) : cap
}

/** Which warning level (index into LEVELS) a fill ratio has reached, or -1 below the first. */
export function levelFor(ratio: number): number {
  let level = -1
  LEVELS.forEach((threshold, index) => {
    if (ratio >= threshold) level = index
  })
  return level
}

/** The installed local model to suggest instead: the largest window, clearly bigger than this one. */
export function largerModel(current: string, windows: ReadonlyMap<string, number>): string | undefined {
  const here = windows.get(current) ?? 0
  let best: string | undefined
  let bestWindow = 0
  for (const [id, window] of windows) {
    if (id === current || window < here * 1.5 || window <= bestWindow) continue
    best = id
    bestWindow = window
  }
  return best
}

const thousands = (tokens: number) =>
  tokens >= 10_000 ? `${Math.round(tokens / 1000)}K` : `${(tokens / 1000).toFixed(1)}K`

/** The form's explanation. */
export function describeFill(model: string, used: number, window: number): string {
  const percent = Math.min(99, Math.round((used / window) * 100))
  return [
    `This conversation now uses about ${percent}% of what ${model} can hold on this computer ` +
      `(${thousands(used)} of ${thousands(window)} tokens).`,
    "Atlara will compress older messages automatically before it fills, so nothing is cut off. " +
      "For a long task, a larger model keeps more of the conversation in view. For an unrelated task, start a new session.",
  ].join("\n")
}

type AgentModels = { data?: ReadonlyArray<{ id?: string; context_window?: number }> }

async function fetchJSON(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}

/** Each installed local model's window on this machine: the agent's own numbers, else Ollama's num_ctx. */
export async function localWindows(ids: ReadonlyArray<string>, fetcher = fetchJSON): Promise<Map<string, number>> {
  const windows = new Map<string, number>()
  const listed = (await fetcher(AGENT_MODELS).catch(() => undefined)) as AgentModels | undefined
  for (const model of listed?.data ?? []) {
    if (model.id && typeof model.context_window === "number" && model.context_window > 0) {
      windows.set(model.id, model.context_window)
    }
  }
  await Promise.all(
    ids
      .filter((id) => !windows.has(id))
      .map(async (id) => {
        const show = (await fetcher(OLLAMA_SHOW, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: id }),
        }).catch(() => undefined)) as { parameters?: string } | undefined
        const window = parseNumCtx(show?.parameters)
        if (window !== undefined) windows.set(id, window)
      }),
  )
  return windows
}

type ContextMessage = {
  readonly type: string
  readonly model?: { readonly id: string; readonly providerID: string }
  readonly tokens?: {
    readonly input: number
    readonly output: number
    readonly reasoning?: number
    readonly cache?: { readonly read: number; readonly write: number }
  }
}

/** The local model the conversation last ran on and how many tokens its last turn held, if it was local. */
export function lastLocalTurn(messages: ReadonlyArray<ContextMessage>): { model: string; used: number } | undefined {
  const last = messages.findLast((message) => message.type === "assistant" && message.tokens !== undefined)
  if (!last?.model || last.model.providerID !== PROVIDER_ID || !last.tokens) return undefined
  const t = last.tokens
  // Same sum as the schema's TokenUsage.total(): `input` excludes cached tokens.
  const used = t.input + t.output + (t.reasoning ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0)
  return used > 0 ? { model: last.model.id, used } : undefined
}

export const Plugin = define({
  id: "atlara.context-guard",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    const windows = new Map<string, number>()
    // The local models' ids, as last seen by the transform below (provider.list() has no models).
    let localIds: string[] = []
    // Highest warning level shown per session (re-armed when the conversation shrinks).
    const warned = new Map<string, number>()
    const pending = yield* FiberMap.make<string>()

    // Part 1: real windows for the local models, set once Atlara answers (it may still be starting).
    yield* ctx.provider.transform((providers) => {
      const record = providers.get(PROVIDER_ID)
      if (!record) return
      localIds = Array.from(record.models.keys())
      for (const id of localIds) {
        const window = windows.get(id)
        if (window === undefined) continue
        providers.models.update(PROVIDER_ID, id, (model) => {
          model.limit.context = window
          model.limit.output = outputLimit(window, model.limit.output)
        })
      }
    })
    const learnWindows = Effect.gen(function* () {
      // Builds the provider list, so the transform above has seen the local models.
      yield* ctx.provider.reload()
      if (localIds.length === 0) return
      const ids = localIds
      const found = yield* Effect.promise(() => localWindows(ids))
      if (found.size === 0) return
      for (const [id, window] of found) windows.set(id, window)
      yield* ctx.provider.reload()
      yield* Effect.logInfo("Atlara local model windows", { windows: Object.fromEntries(found) })
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Atlara local model windows unavailable", { cause })))
    if (!AtlaraEngineLink.enabled()) yield* learnWindows.pipe(Effect.forkScoped({ startImmediately: true }))

    const cloudConnected = Effect.gen(function* () {
      if (DeviceCredential.key()) return true
      return (yield* ctx.integration.connection.active(CLOUD_PROVIDER_ID)) !== undefined
    }).pipe(Effect.orElseSucceed(() => false))

    const warn = Effect.fn("AtlaraContextGuard.warn")(function* (
      sessionID: Session.ID,
      model: string,
      used: number,
      window: number,
    ) {
      const larger = largerModel(model, windows)
      const options = [
        { value: KEEP, label: KEEP, description: "Atlara compresses older messages automatically when needed" },
        { value: COMPRESS, label: COMPRESS, description: "Summarise the older part of this conversation now" },
        ...(larger
          ? [
              {
                value: SWITCH_PREFIX + larger,
                label: SWITCH_PREFIX + larger,
                description: `Installed here, holds about ${thousands(windows.get(larger) ?? 0)} tokens`,
              },
            ]
          : []),
        ...((yield* cloudConnected)
          ? [
              {
                value: CLOUD,
                label: CLOUD,
                description: "Continue in the cloud with your Atlara account (uses credits)",
              },
            ]
          : []),
      ]
      const state = yield* forms.ask({
        sessionID,
        title: "Conversation getting long",
        metadata: { kind: "atlara.context-guard", model },
        fields: [
          {
            key: "choice",
            title: `${model} is filling up`,
            description: describeFill(model, used, window),
            type: "string",
            options,
            custom: false,
          },
        ],
      })
      if (state.status !== "answered") return
      const raw = state.answer["choice"]
      const choice = Array.isArray(raw) ? raw[0] : raw
      const switchTo = (provider: string, id: string) =>
        ctx.session.switchModel({
          sessionID,
          model: { providerID: Provider.ID.make(provider), id: Model.ID.make(id) },
        })
      if (choice === COMPRESS) return yield* ctx.session.compact({ sessionID })
      if (choice === CLOUD) return yield* switchTo(CLOUD_PROVIDER_ID, "auto")
      if (typeof choice === "string" && choice.startsWith(SWITCH_PREFIX)) {
        return yield* switchTo(PROVIDER_ID, choice.slice(SWITCH_PREFIX.length))
      }
    })

    // Part 2: tell the developer as the window fills.
    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (event.background.length > 0) return
        const turn = lastLocalTurn(yield* ctx.session.context({ sessionID: event.sessionID }))
        if (!turn) return
        if (AtlaraEngineLink.enabled()) {
          windows.clear()
          for (const model of AtlaraEngineLink.shared().snapshot.models)
            if (model.context) windows.set(model.name, model.context)
        }
        const window = windows.get(turn.model)
        if (window === undefined) return
        const ratio = turn.used / window
        if (ratio < REARM_BELOW) {
          warned.delete(event.sessionID)
          return
        }
        const level = levelFor(ratio)
        if (level < 0 || level <= (warned.get(event.sessionID) ?? -1)) return
        warned.set(event.sessionID, level)
        // Ask in the background: the hook must return while the developer decides.
        yield* FiberMap.run(
          pending,
          event.sessionID,
          warn(event.sessionID, turn.model, turn.used, window).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("context guard failed", { sessionID: event.sessionID, cause }),
            ),
          ),
        )
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("context guard check failed", { sessionID: event.sessionID, cause }),
        ),
      ),
    )
  }),
})
