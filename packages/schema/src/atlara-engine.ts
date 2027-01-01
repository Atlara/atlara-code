export * as AtlaraEngine from "./atlara-engine.js"

// ATLARA: models on this computer, run by the Atlara Engine. The core plugin (`packages/core/src/plugin/atlara-engine.ts`)
// keeps the engine running; the first launch and the new-session screen show this and start downloads.

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const Download = Schema.Struct({
  model: Schema.String,
  state: Schema.Literals(["downloading", "done", "failed", "cancelled"]),
  done: Schema.Number,
  total: Schema.Number,
  /** What went wrong and what to do about it. */
  error: Schema.optional(Schema.String),
})
export type Download = typeof Download.Type

/** A model the developer can have on this computer instead. `sizeGB` is 0 when it is already here. */
export const Choice = Schema.Struct({
  model: Schema.String,
  sizeGB: Schema.Number,
  kind: Schema.Literals(["recommended", "capable", "faster"]),
  /** How well it codes, 0 to 5; absent when it is not rated. */
  coding: Schema.optional(Schema.Number),
})
export type Choice = typeof Choice.Type

export const State = Schema.Struct({
  /** `off`: local models come from the Atlara app here. `preparing`: the engine is being fetched or started.
   * `account`: the engine is not here yet, and downloading it needs a free Atlara account. */
  phase: Schema.Literals(["off", "preparing", "account", "ready", "failed"]),
  error: Schema.optional(Schema.String),
  /** The coding model that answers now, and its context window in tokens. */
  model: Schema.optional(Schema.String),
  window: Schema.optional(Schema.Number),
  /** A coding model worth downloading for this computer: there is none yet, or this one is clearly better. */
  offer: Schema.optional(Schema.Struct({ model: Schema.String, sizeGB: Schema.Number })),
  /** The recommended model first; absent or one where there is nothing to choose between. */
  choices: Schema.optional(Schema.Array(Choice)),
  downloads: Schema.Array(Download),
})
export type State = typeof State.Type

const Nothing = Schema.toStandardSchemaV1(Schema.Struct({}))
const Model = Schema.toStandardSchemaV1(Schema.Struct({ model: Schema.String }))
const Output = Schema.toStandardSchemaV1(State)

export const Definition = Rpc.define({
  id: "atlara.engine",
  methods: {
    get: { input: Nothing, output: Output },
    download: { input: Model, output: Output },
    /** Has this model answer from now on, in place of the one that is here or on its way. */
    choose: { input: Model, output: Output },
    cancel: { input: Model, output: Output },
  },
  events: {},
})
