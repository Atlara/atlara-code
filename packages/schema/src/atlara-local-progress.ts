export * as AtlaraLocalProgress from "./atlara-local-progress.js"

// ATLARA: what the model on this computer is doing for a Session's request, while no reply text has arrived yet.
// The core plugin (`packages/core/src/plugin/atlara-local-progress.ts`) reads it from the Atlara Engine, or
// from the Atlara app's agent where there is no engine (`GET /api/request-progress`); the composer's status line (`packages/app/src/composer/atlara-local-status.tsx`)
// shows it.

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const Phase = Schema.Literals(["waiting", "loading", "reading", "writing"])
export type Phase = typeof Phase.Type

export const State = Schema.Struct({
  /** A local request of this Session is running and its progress is known. */
  active: Schema.Boolean,
  phase: Schema.optional(Phase),
  model: Schema.optional(Schema.String),
  /** Prompt tokens read so far, in all, and restored from the saved prompt instead of read. */
  read: Schema.optional(Schema.Number),
  total: Schema.optional(Schema.Number),
  cached: Schema.optional(Schema.Number),
  /** While loading: bytes fetched so far of a part that is downloaded the first time a model runs. */
  fetched: Schema.optional(Schema.Number),
  /** Measured reading speed of this request (tokens per second), once two reports have come in. */
  readPerSecond: Schema.optional(Schema.Number),
  /** When the request started and last moved (epoch ms). */
  startedAt: Schema.optional(Schema.Number),
  movedAt: Schema.optional(Schema.Number),
  /** Set when the request was stopped because nothing moved for too long. */
  stalled: Schema.optional(Schema.Boolean),
})
export type State = typeof State.Type

export const Definition = Rpc.define({
  id: "atlara.local-progress",
  methods: {
    get: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
    },
  },
  events: {},
})
