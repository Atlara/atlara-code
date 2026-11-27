export * as AtlaraChallenge from "./atlara-challenge.js"

// ATLARA: challenge mode rules. Now and then, before a plan is applied, the agent asks the
// developer one question about the riskiest part of the plan. The app decides WHEN (these pure
// rules); the model only writes the question, grounded in code it read. Nothing is scored or
// stored except the developer's own "stop challenging me here" choice, which stays on the device.

export type Level = "off" | "sometimes" | "mentor"
export const DEFAULT_LEVEL: Level = "sometimes"

export function parseLevel(value: unknown): Level | undefined {
  const text = typeof value === "string" ? value.trim().toLowerCase() : ""
  return text === "off" || text === "sometimes" || text === "mentor" ? text : undefined
}

/** Precedence: the developer's own opt-out, then the repo's setting, then the app setting. */
export function resolveLevel(input: {
  readonly optedOut: boolean
  readonly repo: unknown
  readonly app: unknown
}): Level {
  if (input.optedOut) return "off"
  return parseLevel(input.repo) ?? parseLevel(input.app) ?? DEFAULT_LEVEL
}

/** Areas where a wrong assumption is expensive, with the name shown to the developer. Matched against the plan's own words. */
const RISK_AREAS: ReadonlyArray<readonly [string, RegExp]> = [
  ["data migration", /\bmigrat(e|ion|ions)\b/iu],
  ["database schema", /\bschema\b/iu],
  ["dropping data", /\b(drop|drops|dropping|dropped|truncate\w*)\b/iu],
  ["deleting code or data", /\b(delete|deletes|deleting|remove|removes|removing)\b/iu],
  ["auth and secrets", /\b(auth|authenticat\w*|authoriz\w*|login|password|token|secret|credential|permission)s?\b/iu],
  ["security", /\b(security|encrypt\w*|crypto\w*)\b/iu],
  ["concurrency", /\b(concurren\w*|thread\w*|lock|locks|mutex|race|deadlock|async|parallel)\b/iu],
  ["public API", /\b(public api|endpoint|breaking change|backward[- ]compatib\w*)\b/iu],
  ["payments", /\b(payment|billing|invoice|refund)s?\b/iu],
]
const RISKY = RISK_AREAS.map(([, pattern]) => pattern)

/** The risk areas a plan touches, by name. */
export function riskAreas(plan: string): string[] {
  return RISK_AREAS.filter(([, pattern]) => pattern.test(plan)).map(([name]) => name)
}

/** A plan this long is worth a check even without risky words. */
export const BIG_PLAN_STEPS = 4

const STEP_LINE = /^\s*(?:\d+[.)]|[-*•]|\[[ x]\])\s+\S/u
const HURRY = /\b(hotfix|hot fix|urgent|asap|just do it|quick fix|no questions)\b/iu

export function planSteps(plan: string): number {
  return plan.split(/\r?\n/u).filter((line) => STEP_LINE.test(line)).length
}

export function isRisky(plan: string): boolean {
  return RISKY.some((pattern) => pattern.test(plan)) || planSteps(plan) >= BIG_PLAN_STEPS
}

/** Approving faster than a quick skim (words per second) is approving without reading. */
export const SKIM_WORDS_PER_SECOND = 8
/** Even a short plan takes this long to read. */
export const MIN_READ_SECONDS = 4
/** Rubber-stamped approvals in a row, in a project, before small plans get a check too. */
export const RUBBER_STAMP_STREAK = 2
/** Challenges per session at most, when rubber-stamping is what triggers them. */
export const MAX_CHALLENGES_PER_SESSION = 2

/** Whether the developer approved the plan too fast to have read it. */
export function rubberStamped(plan: string, secondsToApprove: number): boolean {
  const words = plan.split(/\s+/u).filter(Boolean).length
  return secondsToApprove < Math.max(MIN_READ_SECONDS, words / SKIM_WORDS_PER_SECOND)
}

/** Whether to challenge before this plan is approved. */
export function shouldChallenge(input: {
  readonly level: Level
  readonly plan: string
  /** The developer's request that led to the plan. */
  readonly request: string
  /** Challenges already asked in this session. */
  readonly askedInSession: number
  /** Plans approved in a row, in this project, without reading them (rubberStamped). */
  readonly rubberStamps?: number
}): boolean {
  if (input.level === "off") return false
  if (HURRY.test(input.request)) return false
  if (input.level === "mentor") return true
  if (input.askedInSession === 0 && isRisky(input.plan)) return true
  // A developer who keeps approving without reading gets a check on small plans too.
  return (input.rubberStamps ?? 0) >= RUBBER_STAMP_STREAK && input.askedInSession < MAX_CHALLENGES_PER_SESSION
}

/** The per-turn note that asks the agent for the question. Sent only on challenge turns, after
 *  the standing prompt, so the prompt cache is unaffected. */
export const NOTE = [
  "[Atlara challenge mode] Before this plan is applied, check that the developer understands its riskiest part.",
  "Use the question tool once: ask ONE short question about that part, based on code you actually read,",
  "naming the file (and the line if you know it). Give three short options, exactly one correct, and do not mark",
  "any option as recommended or correct. After they answer, say in one or two sentences whether they were right",
  "and why, pointing at the code. Do not change the plan and do not edit files.",
].join(" ")

export const NOTE_DESCRIPTION = "Quick check before applying the plan"
