// ATLARA: what the composer's cache chip says (CODE-21, phase 1). The formula is shared with the core plugin
// (`@opencode/util/atlara-cache-state`); this only turns the session's messages into its input and the result into
// words. Messages are read loosely: the app may hold times as epoch numbers or as DateTime values.

import {
  cacheLifetimeMs,
  cacheState,
  formatRemaining,
  formatTokens,
  type Step,
  type Usage,
} from "@opencode/util/atlara-cache-state"

/** The local Atlara runtime keeps its own prefix cache, by memory rather than by time, so the chip says nothing. */
const LOCAL_PROVIDERS = new Set(["atlara"])

/** The plain countdown stays out of the way until less than this is left. */
const COUNTDOWN_VISIBLE_MS = 2 * 60_000

type Loose = { readonly [key: string]: unknown }

const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null

/** Epoch milliseconds from a number, a Date or an Effect DateTime (which carries `epochMillis`). */
export function millis(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (value instanceof Date) return value.getTime()
  if (isObject(value) && typeof value.epochMillis === "number") return value.epochMillis
  return undefined
}

function usage(value: unknown): Usage | undefined {
  if (!isObject(value) || !isObject(value.cache)) return undefined
  const { input } = value
  const { read, write } = value.cache
  if (typeof input !== "number" || typeof read !== "number" || typeof write !== "number") return undefined
  return { input, cache: { read, write } }
}

/** The session's finished replies, oldest first, in the shared formula's shape. */
export function stepsFromMessages(messages: ReadonlyArray<unknown>): Step[] {
  return messages.flatMap((message) => {
    if (!isObject(message) || message.type !== "assistant" || !isObject(message.model) || !isObject(message.time))
      return []
    const { providerID, id } = message.model
    const at = millis(message.time.completed) ?? millis(message.time.created)
    if (typeof providerID !== "string" || typeof id !== "string" || at === undefined) return []
    const tokens = usage(message.tokens)
    return [
      {
        model: `${providerID}/${id}`,
        at,
        ...(tokens ? { tokens } : {}),
        ...(typeof message.cost === "number" ? { cost: message.cost } : {}),
        failed: message.error !== undefined && message.error !== null,
      },
    ]
  })
}

export type CacheChip = {
  readonly warm: boolean
  /** A plain countdown with plenty of time left: keep the clock running, but do not draw the chip yet. */
  readonly hidden: boolean
  readonly label: string
  /** One-line headline of the panel the chip opens. */
  readonly headline: string
  readonly detail: string
  /** Cached tokens, for the keep-warm offer. */
  readonly tokens: number
  /** When the chip next needs redrawing (epoch ms), or undefined when it no longer changes on its own. */
  readonly expiresAt?: number
  /** Keep-warm is running until this time (epoch ms). */
  readonly keptUntil?: number
}

/** What the keep-warm plugin reports for the Session (`AtlaraKeepWarm.State`), the fields used here. */
export type KeepWarm = { readonly until?: number; readonly warmUntil?: number }

const ESTIMATE =
  "This is an estimate: the provider decides how long it keeps a cache, and Atlara Code cannot ask it."

/**
 * What the chip shows, or undefined when there is nothing to say: no reply yet, a model on this computer, or a
 * provider that never reported reading anything from a cache.
 */
export function cacheChip(
  messages: ReadonlyArray<unknown>,
  now: number,
  ttl?: string,
  keepWarm?: KeepWarm,
): CacheChip | undefined {
  const steps = stepsFromMessages(messages)
  const state = cacheState(steps, now, () => cacheLifetimeMs(ttl), () => undefined)
  if (!state) return undefined
  if (LOCAL_PROVIDERS.has(state.model.slice(0, state.model.indexOf("/")))) return undefined
  if (!steps.some((step) => step.model === state.model && (step.tokens?.cache.read ?? 0) > 0)) return undefined
  const size = formatTokens(state.promptTokens)
  const running = keepWarm?.until !== undefined && keepWarm.until > now ? keepWarm.until : undefined
  // A keep-warm refresh reads the cache without adding a message, so its clock can run past the replies' one.
  const expiresAt = Math.max(state.warm ? state.expiresAt : 0, keepWarm?.warmUntil ?? 0)
  if (expiresAt > now)
    return {
      warm: true,
      // Compared in the whole seconds the label shows, so "2:00" itself never appears.
      hidden: !running && Math.ceil((expiresAt - now) / 1_000) * 1_000 >= COUNTDOWN_VISIBLE_MS,
      label: running ? `Kept warm · ${formatRemaining(running - now)}` : `Cached · ${formatRemaining(expiresAt - now)}`,
      headline: running
        ? `Keeping the cache warm for ${formatRemaining(running - now)} more`
        : `Cache warm for about ${formatRemaining(expiresAt - now)}`,
      detail:
        `About ${size} tokens of this conversation are cached` +
        (state.warm ? ` (${Math.round(state.hitRate * 100)}% of the last request was read from the cache)` : "") +
        ". Your next message reads them at the cheap cached price. Switching model now reads them all again at full " +
        `price. ${ESTIMATE}`,
      tokens: state.promptTokens,
      expiresAt: running ? Math.min(expiresAt, running) : expiresAt,
      ...(running ? { keptUntil: running } : {}),
    }
  return {
    warm: false,
    hidden: false,
    label: "Cache likely expired · safe to switch",
    headline: "Safe to switch model now",
    detail:
      `The cache has most likely expired, so your next message reads the whole conversation (${size} tokens) again ` +
      `at full price whichever model answers. Switching model now costs nothing extra. ${ESTIMATE}`,
    tokens: state.promptTokens,
  }
}
