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
  readonly label: string
  readonly detail: string
  /** When the chip next needs redrawing (epoch ms), or undefined when it no longer changes on its own. */
  readonly expiresAt?: number
}

/**
 * What the chip shows, or undefined when there is nothing to say: no reply yet, a model on this computer, or a
 * provider that never reported reading anything from a cache.
 */
export function cacheChip(messages: ReadonlyArray<unknown>, now: number, ttl?: string): CacheChip | undefined {
  const steps = stepsFromMessages(messages)
  const state = cacheState(steps, now, () => cacheLifetimeMs(ttl), () => undefined)
  if (!state) return undefined
  if (LOCAL_PROVIDERS.has(state.model.slice(0, state.model.indexOf("/")))) return undefined
  if (!steps.some((step) => step.model === state.model && (step.tokens?.cache.read ?? 0) > 0)) return undefined
  const size = formatTokens(state.promptTokens)
  if (state.warm)
    return {
      warm: true,
      label: `Cached · ${formatRemaining(state.expiresAt - now)}`,
      detail:
        `About ${size} tokens of this conversation are cached (${Math.round(state.hitRate * 100)}% of the last ` +
        "request was read from the cache). Switching model now reads it all again at full price. " +
        "The time left is an estimate: the provider decides how long it keeps a cache.",
      expiresAt: state.expiresAt,
    }
  return {
    warm: false,
    label: "Cache expired",
    detail:
      `The cache has probably expired, so your next message reads the whole conversation (${size} tokens) again ` +
      "whichever model answers. Switching model now costs nothing extra.",
  }
}
