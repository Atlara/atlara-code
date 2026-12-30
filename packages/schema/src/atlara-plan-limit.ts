export * as AtlaraPlanLimit from "./atlara-plan-limit.js"

// ATLARA: continue a Session when a ChatGPT or Claude plan reaches its usage limit. The core plugin
// (`packages/core/src/plugin/atlara-plan-limit.ts`) notices the limit, works out the ways to go on and carries the
// chosen one out; clients show them and send the choice.

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const Plan = Schema.Literals(["chatgpt", "claude"])
export type Plan = typeof Plan.Type

/** What to do when a plan runs out: ask each time, or one of the choices without asking. */
export const Preference = Schema.Literals(["ask", "computer", "cloud", "wait"])
export type Preference = typeof Preference.Type

export const Choice = Schema.Literals(["computer", "cloud", "wait"])
export type Choice = typeof Choice.Type

export const State = Schema.Struct({
  plan: Plan,
  /** `asking`: waiting for a choice. `waiting`: goes on by itself at `resetsAt`. `continued`: goes on elsewhere. */
  phase: Schema.Literals(["asking", "waiting", "continued"]),
  /** When the plan is back (epoch ms); absent when the provider did not say. */
  resetsAt: Schema.optional(Schema.Number),
  /** Where the Session went on, once `continued`. */
  on: Schema.optional(Schema.Literals(["computer", "cloud", "other"])),
  /** Files changed since the developer's last message. */
  files: Schema.Number,
  /** To-dos not finished yet. */
  steps: Schema.Number,
  /** The coding model on this computer, when Atlara has chosen one; `fits` is whether it can hold the conversation. */
  computer: Schema.optional(Schema.Struct({ model: Schema.String, fits: Schema.Boolean })),
  /** Atlara Cloud, when connected; `credits` is roughly what reading the conversation once costs. */
  cloud: Schema.optional(Schema.Struct({ credits: Schema.optional(Schema.Number) })),
})
export type State = typeof State.Type

const Output = Schema.toStandardSchemaV1(Schema.NullOr(State))
const SessionInput = Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String }))
/** The preference and when the developer chose it (epoch ms), 0 when they never did. */
export const ChosenPreference = Schema.Struct({ preference: Preference, at: Schema.Number })
export type ChosenPreference = typeof ChosenPreference.Type
const PreferenceValue = Schema.toStandardSchemaV1(ChosenPreference)

export const Definition = Rpc.define({
  id: "atlara.plan-limit",
  methods: {
    get: { input: SessionInput, output: Output },
    /** Go on as chosen; nothing changes when the choice is not available here. */
    choose: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, choice: Choice })),
      output: Output,
    },
    /** Go on with a model the developer picked. */
    pick: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ sessionID: Schema.String, providerID: Schema.String, modelID: Schema.String }),
      ),
      output: Output,
    },
    /** Stop waiting and ask again. */
    reopen: { input: SessionInput, output: Output },
    /** Back to the plan's model. */
    back: { input: SessionInput, output: Output },
    /** Put the question, or the "plan is back" note, away. */
    dismiss: { input: SessionInput, output: Output },
    /**
     * What to do from now on. It is kept here because a Session no client shows runs out as well. The latest choice
     * wins and is returned, so a client that was away cannot bring an older one back.
     */
    syncPreference: { input: PreferenceValue, output: PreferenceValue },
  },
  events: {
    changed: { schema: SessionInput },
  },
})
