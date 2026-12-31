import type { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { engineTip } from "./atlara-engine-text"

// ATLARA: a quiet line under the new-session composer that offers what is missing: the free Atlara app (local
// models) when no local model is available, else an Atlara Cloud key when none is connected. Dismissing it hides
// it for a week. Where Atlara Code runs local models itself, it offers to download one instead of the app. Shown instead of OpenCode's "connect a provider" tip.

export const ATLARA_DOWNLOAD_URL = "https://atlara.ai/download"
const ATLARA_INSTALLERS = "https://cloud.atlara.ai/downloads"

/** The Atlara app's installer for this computer, so one click downloads it; the download page elsewhere. */
export function atlaraInstallerUrl(userAgent: string, desktop: boolean): string {
  if (/Windows/u.test(userAgent)) return `${ATLARA_INSTALLERS}/Atlara_latest_x64-setup.exe`
  // Every Mac browser says "Intel". Only the desktop app, which ships for Apple silicon alone, knows this package runs.
  if (desktop && /Mac OS X|Macintosh/u.test(userAgent)) return `${ATLARA_INSTALLERS}/Atlara_latest_aarch64.pkg`
  return ATLARA_DOWNLOAD_URL
}
export const ATLARA_CLOUD_URL = "https://cloud.atlara.ai"
export const ATLARA_TIP_DISMISSAL_MS = 7 * 24 * 60 * 60 * 1000

export type AtlaraTip = "app" | "cloud"
/** Needs an account before models on this computer can be downloaded; signing in happens in the app. */
export const ATLARA_ACCOUNT_TIP = "Sign up free or sign in to code offline and with cloud models"

export const ATLARA_TIP_TEXT: Readonly<Record<AtlaraTip, string>> = {
  app: "Code offline with free local models: download the Atlara app",
  cloud: "Larger models when you need them: add an Atlara Cloud key",
}

export const atlaraTipUrl = (tip: AtlaraTip, userAgent: string, desktop: boolean) =>
  tip === "app" ? atlaraInstallerUrl(userAgent, desktop) : ATLARA_CLOUD_URL

/** Providers as the catalog lists them: an id and its models. */
type Connected = ReadonlyArray<{ readonly id: string; readonly models?: Readonly<Record<string, unknown>> }>

/** Which Atlara tip to show, if any. */
export function atlaraTip(input: {
  readonly connected: Connected
  readonly dismissedAt: number
  readonly now: number
  readonly engine?: AtlaraEngine.State
}): AtlaraTip | "engine" | "account" | undefined {
  if (input.now - input.dismissedAt < ATLARA_TIP_DISMISSAL_MS) return undefined
  if (input.engine?.phase === "account") return "account"
  if (engineTip(input.engine)) return "engine"
  const local =
    input.engine !== undefined ||
    input.connected.some((provider) => provider.id === "atlara" && Object.keys(provider.models ?? {}).length > 0)
  if (!local) return "app"
  const cloud = input.connected.some((provider) => provider.id === "atlara-cloud")
  return cloud ? undefined : "cloud"
}
