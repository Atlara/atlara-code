// ATLARA: the ways to go on when a plan runs out, in the order the card lists them.

import type { AtlaraPlanLimit } from "@opencode/schema/atlara-plan-limit"

export type PlanLimitOption = AtlaraPlanLimit.Choice | "connect" | "setup" | "other"

export type PlanLimitOptions = {
  readonly options: ReadonlyArray<PlanLimitOption>
  /** The one worth pointing out: none while something has to be set up first. */
  readonly suggested?: PlanLimitOption
}

/**
 * This computer comes first when its model can hold the conversation; otherwise Atlara Cloud does, because a shortened
 * conversation loses detail. Waiting needs a time to wait for. With nowhere to go on, the card offers to set one up.
 */
export function planLimitOptions(state: AtlaraPlanLimit.State): PlanLimitOptions {
  const wait = state.resetsAt === undefined ? [] : (["wait"] as const)
  if (state.computer?.fits)
    return { options: ["computer", ...(state.cloud ? (["cloud"] as const) : []), ...wait], suggested: "computer" }
  if (state.cloud)
    return { options: ["cloud", ...(state.computer ? (["computer"] as const) : []), ...wait], suggested: "cloud" }
  if (state.computer) return { options: ["connect", "computer", ...wait] }
  return { options: ["connect", "setup", "other", ...wait] }
}

/**
 * The option Continue acts on. `previous` is the one before the last change, or null at first.
 *
 * What is available can change while the card is open: Atlara closes, or picks another model. The selection then moves
 * on, but never by itself from a free way to Atlara Cloud: a click meant for this computer must not spend credits.
 */
export function selectedOption(
  previous: PlanLimitOption | null | undefined,
  picked: PlanLimitOption | undefined,
  list: PlanLimitOptions,
): PlanLimitOption | undefined {
  if (picked && list.options.includes(picked)) return picked
  const next = list.suggested ?? list.options[0]
  const wasFree = previous === undefined || previous === "computer" || previous === "wait"
  return next === "cloud" && wasFree ? undefined : next
}

/** Only a choice the engine can repeat by itself can be made "every time". */
export const repeats = (option: PlanLimitOption): option is AtlaraPlanLimit.Choice =>
  option === "computer" || option === "cloud" || option === "wait"
