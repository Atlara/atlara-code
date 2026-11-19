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

/** Areas where a wrong assumption is expensive. Matched against the plan's own words. */
const RISKY = [
  /\bmigrat(e|ion|ions)\b/iu,
  /\bschema\b/iu,
  /\b(drop|truncate)\b/iu,
  /\b(delete|deletes|deleting|remove|removes|removing)\b/iu,
  /\b(auth|authenticat\w*|authoriz\w*|login|password|token|secret|credential|permission)s?\b/iu,
  /\b(security|encrypt\w*|crypto\w*)\b/iu,
  /\b(concurren\w*|thread\w*|lock|locks|mutex|race|deadlock|async|parallel)\b/iu,
  /\b(public api|endpoint|breaking change|backward[- ]compatib\w*)\b/iu,
  /\b(payment|billing|invoice|refund)s?\b/iu,
]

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

/** Whether to challenge before this plan is approved. */
export function shouldChallenge(input: {
  readonly level: Level
  readonly plan: string
  /** The developer's request that led to the plan. */
  readonly request: string
  /** Challenges already asked in this session. */
  readonly askedInSession: number
}): boolean {
  if (input.level === "off") return false
  if (HURRY.test(input.request)) return false
  if (input.level === "mentor") return true
  return input.askedInSession === 0 && isRisky(input.plan)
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
