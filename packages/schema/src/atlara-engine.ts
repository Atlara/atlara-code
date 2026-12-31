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
    cancel: { input: Model, output: Output },
  },
  events: {},
})
