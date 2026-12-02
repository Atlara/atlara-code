// ATLARA: whether the background service has to restart to get Atlara's settings (kept free of Electron for
// tests). The service outlives the app and keeps the environment it was started with, so the app records what
// the running service got: a fingerprint of the Atlara settings (atlaraServiceSettings) and of the Atlara Cloud
// key. The Atlara app passes that key as ATLARA_API_KEY when it opens Atlara Code (App Bridge), only to that
// launch. A later launch without it (Start menu, Dock) keeps a running service that has it; a launch with a
// different key restarts the service so the new key is used. Only a SHA-256 of the key is saved, never the key.

import { createHash } from "node:crypto"

/** The variable Atlara Cloud reads its key from (packages/core/src/plugin/atlara-cloud.ts ENV_KEY). */
export const CLOUD_KEY_ENV = "ATLARA_API_KEY"

export type Stamp = { readonly settings: string; readonly cloudKey: string }

/** "" when there is no key. */
export function cloudKeyFingerprint(key: string | undefined): string {
  const value = key?.trim()
  return value ? createHash("sha256").update(value).digest("hex") : ""
}

/** The saved stamp: the settings fingerprint, then the key's on the next line. An older stamp has no key line. */
export function parseStamp(text: string): Stamp {
  const [settings = "", cloudKey = ""] = text.trim().split("\n")
  return { settings: settings.trim(), cloudKey: cloudKey.trim() }
}

export function formatStamp(stamp: Stamp): string {
  return `${stamp.settings}\n${stamp.cloudKey}`
}

/**
 * What to do with the background service at start, given what the running one was started with (`previous`)
 * and this launch's environment (`current`):
 * - "restart": the settings changed, or this launch brings a key the service doesn't have. Stop a running
 *   service so the next one starts with this environment.
 * - "keep-if-running": this launch has no key but the service was given one. A running service keeps it;
 *   if none is running, the new one starts without a key and the stamp must say so.
 * - "keep": nothing to change.
 */
export function serviceDecision(previous: Stamp, current: Stamp): "restart" | "keep-if-running" | "keep" {
  if (previous.settings !== current.settings) return "restart"
  if (current.cloudKey && current.cloudKey !== previous.cloudKey) return "restart"
  if (!current.cloudKey && previous.cloudKey) return "keep-if-running"
  return "keep"
}
