// ATLARA: a quiet line under the new-session composer that offers what is missing: the free Atlara app (local
// models) when no local model is available, else an Atlara Cloud key when none is connected. Dismissing it hides
// it for a week. Shown instead of OpenCode's "connect a provider" tip.

export const ATLARA_DOWNLOAD_URL = "https://atlara.ai/download"
export const ATLARA_CLOUD_URL = "https://cloud.atlara.ai"
export const ATLARA_TIP_DISMISSAL_MS = 7 * 24 * 60 * 60 * 1000

export type AtlaraTip = "app" | "cloud"

export const ATLARA_TIP_TEXT: Readonly<Record<AtlaraTip, string>> = {
  app: "Free local models for Atlara Code: get the Atlara app",
  cloud: "Larger models when you need them: add an Atlara Cloud key",
}

export const ATLARA_TIP_URL: Readonly<Record<AtlaraTip, string>> = {
  app: ATLARA_DOWNLOAD_URL,
  cloud: ATLARA_CLOUD_URL,
}

/** Providers as the catalog lists them: an id and its models. */
type Connected = ReadonlyArray<{ readonly id: string; readonly models?: Readonly<Record<string, unknown>> }>

/** Which Atlara tip to show, if any. */
export function atlaraTip(input: { readonly connected: Connected; readonly dismissedAt: number; readonly now: number }): AtlaraTip | undefined {
  if (input.now - input.dismissedAt < ATLARA_TIP_DISMISSAL_MS) return undefined
  const local = input.connected.some((provider) => provider.id === "atlara" && Object.keys(provider.models ?? {}).length > 0)
  if (!local) return "app"
  const cloud = input.connected.some((provider) => provider.id === "atlara-cloud")
  return cloud ? undefined : "cloud"
}
