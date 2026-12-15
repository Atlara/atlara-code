// ATLARA: thumbs on a finished turn (CODE-21). The host decides which replies can be rated and where a rating goes;
// without this provider no thumbs show.

import { createContext, useContext, type ParentProps } from "solid-js"

export type TurnRating = "up" | "down" | ""

export type TurnRatingHost = {
  /** Whether replies from this provider can be rated. */
  readonly available: (providerID: string) => boolean
  /** The turn's rating, by the id of its last reply. Reactive. */
  readonly rating: (messageID: string) => TurnRating
  /** Rates the turn that ends with `messageID`; resolves false when the rating could not be sent. */
  readonly rate: (messageID: string, rating: TurnRating) => Promise<boolean>
}

const context = createContext<TurnRatingHost>()

export function TurnRatingProvider(props: ParentProps<{ host: TurnRatingHost }>) {
  return <context.Provider value={props.host}>{props.children}</context.Provider>
}

export const useTurnRating = () => useContext(context)
