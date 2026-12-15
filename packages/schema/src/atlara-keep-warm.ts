export * as AtlaraKeepWarm from "./atlara-keep-warm.js"

// ATLARA: keep a Session's prompt cache warm for a while (CODE-21). The core plugin
// (`packages/core/src/plugin/atlara-keep-warm.ts`) re-sends the Session's last Atlara Cloud request, cut to one output
// token, shortly before the cache would expire; clients only start, stop and read it.

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const State = Schema.Struct({
  /** Whether keep-warm can run now: an Atlara Cloud request of this Session is recent enough to re-send. */
  available: Schema.Boolean,
  /** Keep-warm runs until this time (epoch ms); absent when it is off. */
  until: Schema.optional(Schema.Number),
  /** The cache, as kept warm by this plugin, is expected to last until this time (epoch ms). */
  warmUntil: Schema.optional(Schema.Number),
  /** Refresh requests sent since keep-warm started. */
  refreshes: Schema.Number,
})
export type State = typeof State.Type

const SessionInput = Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String }))
const Output = Schema.toStandardSchemaV1(State)

export const Definition = Rpc.define({
  id: "atlara.keep-warm",
  methods: {
    get: { input: SessionInput, output: Output },
    /** Keep the cache warm for `minutes` from now (capped by the plugin). */
    start: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, minutes: Schema.Number })),
      output: Output,
    },
    stop: { input: SessionInput, output: Output },
  },
  events: {},
})
