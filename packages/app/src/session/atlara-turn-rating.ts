// ATLARA: the desktop host for a turn's thumbs (CODE-21). Ratings go through the core `atlara.feedback` plugin, which
// holds the router's request ids and the Atlara Cloud key; the app only names the turn by its last reply.

import { AtlaraFeedback } from "@opencode/schema/atlara-feedback"
import type { TurnRating, TurnRatingHost } from "@opencode/session-ui/context/turn-rating"
import { createEffect, on } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useServerSDK } from "@/runtime/server/client"

/** Only Atlara Cloud's router can take a rating. */
const RATED_PROVIDERS = new Set(["atlara-cloud"])

export function createTurnRatingHost(session: () => { id: string; directory: string }): TurnRatingHost {
  const sdk = useServerSDK()
  const rpc = sdk.api.rpc(AtlaraFeedback.Definition)
  const [ratings, setRatings] = createStore<Record<string, TurnRating>>({})
  const location = () => ({ location: { directory: session().directory } })

  createEffect(
    on(
      () => session().id,
      (sessionID) => {
        setRatings(reconcile({}))
        void rpc
          .get({ sessionID }, location())
          .then((value) => {
            if (session().id === sessionID) setRatings(reconcile({ ...value }))
          })
          .catch(() => undefined)
      },
    ),
  )

  return {
    available: (providerID) => RATED_PROVIDERS.has(providerID),
    rating: (messageID) => ratings[messageID] ?? "",
    rate: async (messageID, rating) => {
      const sessionID = session().id
      const result = await rpc.rate({ sessionID, messageID, rating }, location())
      if (result.sent === 0) return false
      if (session().id === sessionID) setRatings(messageID, result.rating)
      return true
    },
  }
}
