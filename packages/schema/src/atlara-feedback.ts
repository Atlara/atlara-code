export * as AtlaraFeedback from "./atlara-feedback.js"

// ATLARA: thumbs up/down on a turn answered through Atlara Cloud (CODE-21). The core plugin
// (`packages/core/src/plugin/atlara-feedback.ts`) keeps the router's request ids for each Session and sends a rating
// for every request of the rated turn; clients only name the turn by its last reply.

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const Rating = Schema.Literals(["up", "down", ""])
export type Rating = typeof Rating.Type

/** Ratings of one Session, by the id of the turn's last assistant message. */
export const Ratings = Schema.Record(Schema.String, Rating)
export type Ratings = typeof Ratings.Type

export const Definition = Rpc.define({
  id: "atlara.feedback",
  methods: {
    /** The Session's ratings. */
    get: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Ratings),
    },
    /** Rate the turn that ends with `messageID`; "" clears a rating. `sent` counts the requests the router accepted. */
    rate: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ sessionID: Schema.String, messageID: Schema.String, rating: Rating }),
      ),
      output: Schema.toStandardSchemaV1(Schema.Struct({ rating: Rating, sent: Schema.Number })),
    },
  },
  events: {},
})
