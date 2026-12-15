// ATLARA: how warm a session's prompt cache is and what losing it would cost (CODE-21, phase 1).
//
// In a coding session every request re-sends the whole conversation. While the provider still holds it in its prompt
// cache, that prefix is read at the cache price (Anthropic: a tenth of the input price). Switching model, or pausing
// past the cache's lifetime, re-reads all of it at full price. Developers cannot see this, so a model switch made
// at the wrong moment silently costs a turn's worth of credits or more.
//
// Everything here is an ESTIMATE made on this computer: the provider decides how long it keeps a cache (Anthropic:
// 5 minutes, refreshed on every hit; OpenAI: automatic, not guaranteed; Atlara Auto may pick another model). It is
// worked out from the session's own replies: when the latest one finished, how big its prompt was, and the model's
// published prices. Plain numbers only, so the core plugin and the desktop app share one formula.

/** Atlara bills in credits: 100 credits = 1 USD (`creditsPerUSD` in the router's `atlara_credits.go`). */
export const CREDITS_PER_USD = 100

/** How long a cache entry lives when the model sets no `cache.ttl`: the 5 minutes most explicit caches last. */
export const DEFAULT_CACHE_MS = 5 * 60_000

/**
 * Re-reading the prefix must cost at least this many credits before the developer is interrupted. Most coding
 * prompts are well over 20K tokens, so size alone is no signal: 200K tokens on a cheap model costs less than 30K on
 * a top one. Below this the chip still shows the state; nothing asks.
 */
export const MIN_REBUILD_CREDITS = 25

/** ...and at least this many times the session's average turn, so a costly session is not interrupted for its norm. */
export const TURN_MULTIPLE = 3

export type Usage = {
  readonly input: number
  readonly cache: { readonly read: number; readonly write: number }
}

/** One finished model reply of the session, oldest first. */
export type Step = {
  /** `providerID/modelID`, the unit a cache belongs to. */
  readonly model: string
  /** When the reply finished (or started, when it never finished), in epoch milliseconds. */
  readonly at: number
  readonly tokens?: Usage
  /** What the reply was billed, in USD, when known. */
  readonly cost?: number
  readonly failed?: boolean
}

/** Prices in USD per million tokens. */
export type Price = {
  readonly input: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

const UNITS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }

/** Milliseconds a cache entry lives, from a `cache.ttl` such as "5m" or "1h". */
export function cacheLifetimeMs(ttl: string | undefined): number {
  const match = ttl?.match(/^(\d+)(ms|s|m|h|d)$/)
  return match ? Number(match[1]) * UNITS[match[2]!]! : DEFAULT_CACHE_MS
}

/** Every token of a request's prompt: the part read fresh, read from the cache and written to it. */
export function promptTokens(tokens: Usage): number {
  return tokens.input + tokens.cache.read + tokens.cache.write
}

export type CacheState = {
  /** The model whose cache this is. */
  readonly model: string
  /** Whether the cache is probably still held. */
  readonly warm: boolean
  /** When it probably expires (epoch ms). */
  readonly expiresAt: number
  /** The prompt of the latest measured request: what a switch or an expiry makes the next request read again. */
  readonly promptTokens: number
  /** Share of that prompt the provider read from its cache, 0..1. */
  readonly hitRate: number
  /** What the cache has saved this session, in USD, against reading every cached token at the input price. */
  readonly savedUSD: number
}

/**
 * The cache state after the session's latest reply, or undefined when there is nothing to speak of (no reply yet,
 * or no reply reported its token usage).
 */
export function cacheState(
  steps: ReadonlyArray<Step>,
  now: number,
  lifetimeMs: (model: string) => number,
  priceOf: (model: string) => Price | undefined,
): CacheState | undefined {
  const done = steps.filter((step) => !step.failed)
  const latest = done.at(-1)
  if (!latest) return undefined
  // The latest reply on that model that reported usage: a reply without usage still used (and refreshed) the cache.
  const measured = done.findLast((step) => step.model === latest.model && step.tokens)?.tokens
  if (!measured) return undefined
  const prompt = promptTokens(measured)
  if (prompt <= 0) return undefined
  const expiresAt = latest.at + lifetimeMs(latest.model)
  let savedUSD = 0
  for (const step of done) {
    const price = step.tokens && priceOf(step.model)
    if (!step.tokens || !price || price.cacheRead === undefined) continue
    savedUSD += (step.tokens.cache.read * Math.max(0, price.input - price.cacheRead)) / 1_000_000
  }
  return {
    model: latest.model,
    warm: now < expiresAt,
    expiresAt,
    promptTokens: prompt,
    hitRate: measured.cache.read / prompt,
    savedUSD,
  }
}

/**
 * What the next request on `price`'s model pays to read `tokens` of prompt with no cache: the cache-write price
 * where the provider charges one (it is what a cache-building request is billed), else the input price.
 */
export function rebuildUSD(tokens: number, price: Price): number {
  const perMillion = price.cacheWrite && price.cacheWrite > 0 ? price.cacheWrite : price.input
  return (tokens * perMillion) / 1_000_000
}

/** The session's average cost per turn (one developer message and the replies to it), in USD. */
export function averageTurnUSD(steps: ReadonlyArray<Step>, turns: number): number {
  if (turns <= 0) return 0
  return steps.reduce((sum, step) => sum + (step.cost ?? 0), 0) / turns
}

/** Whether re-reading the prompt costs enough to ask the developer first. */
export function worthAsking(rebuild: number, averageTurn: number): boolean {
  return credits(rebuild) >= MIN_REBUILD_CREDITS && rebuild >= TURN_MULTIPLE * averageTurn
}

/** USD as whole credits, rounded up so a small amount never reads as 0. */
export function credits(usd: number): number {
  // The small allowance keeps float noise (1.01 * 100 = 101.00000000000001) from adding a credit.
  return usd <= 0 ? 0 : Math.max(1, Math.ceil(usd * CREDITS_PER_USD - 1e-9))
}

/** "4:05" for the time left, never negative. */
export function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/** "182K" / "1.2M" for a token count. */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`
  return String(Math.round(tokens))
}
