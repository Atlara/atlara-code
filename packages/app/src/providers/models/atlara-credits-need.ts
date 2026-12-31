// ATLARA: the rules behind the credits labels in the model picker (atlara-credits-tag.tsx).

type Item = { id: string; provider: { id: string } }

/**
 * Auto takes credits while there are some (`auto`) and falls back to free models when they run out (`free`). Any other
 * model takes credits (`uses`) and is refused when there are none left (`missing`).
 */
export type CreditsNeed = "auto" | "free" | "uses" | "missing"

export const isAtlaraAuto = (item: Item) => item.provider.id === "atlara-cloud" && item.id === "auto"

/** Undefined for a model Atlara does not bill. */
export function creditsNeed(item: Item, out: boolean): CreditsNeed | undefined {
  if (item.provider.id !== "atlara-cloud") return undefined
  if (isAtlaraAuto(item)) return out ? "free" : "auto"
  return out ? "missing" : "uses"
}

/** A cost level as Atlara's catalogue writes it, "$" to "$$$$$"; undefined for anything else. */
export const costLevel = (symbol: string | undefined) => (symbol && /^\${1,5}$/.test(symbol) ? symbol : undefined)

const ATLARA_GROUPS = ["atlara", "atlara-cloud"]

/** Models on this computer come first, then Atlara Cloud, then the other providers in their own order (0). */
export function atlaraGroupOrder(a: string, b: string) {
  const place = (id: string) => (ATLARA_GROUPS.includes(id) ? ATLARA_GROUPS.indexOf(id) : ATLARA_GROUPS.length)
  return place(a) - place(b)
}
