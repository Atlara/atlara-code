export * as AtlaraCredits from "./atlara-credits.js"

// ATLARA: whether the connected Atlara Cloud workspace has credits left, as Atlara's last answers showed. The core
// plugin (`packages/core/src/plugin/atlara-credits.ts`) notices it; the model picker labels models with it.

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/** `out`: the last answer said credits have run out. False also means it is not known. */
export const State = Schema.Struct({
  out: Schema.Boolean,
  /** What each model costs next to the others, by id: "$" to "$$$$$". Models without a level are left out. */
  levels: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** How well each rated model codes, 0 to 5, by id; for models on this computer by their plain name ("gemma4:12b"). */
  coding: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
})
export type State = typeof State.Type

export const Definition = Rpc.define({
  id: "atlara.credits",
  methods: {
    get: { input: Schema.toStandardSchemaV1(Schema.Struct({})), output: Schema.toStandardSchemaV1(State) },
  },
  events: {},
})
