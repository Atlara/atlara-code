// ATLARA: whether connecting an Atlara account for the first time comes with free starter credits right now. Atlara
// sets this, so the app asks before it promises anything. The request carries nothing about the developer or the
// computer. No answer (offline, an error, an older server) means no promise.

import { createResource, onCleanup, type Accessor } from "solid-js"

export const FREE_CREDITS_URL = "https://cloud.atlara.ai/agent/v1/app-connect/offer"
export const FREE_CREDITS_TEXT = "Connect your account and get free starter credits. No card needed."

export async function askFreeCredits(request: (url: string, init: RequestInit) => Promise<Response> = fetch) {
  try {
    const response = await request(FREE_CREDITS_URL, { signal: AbortSignal.timeout(5_000) })
    if (!response.ok) return false
    return ((await response.json()) as { free_credits?: unknown } | null)?.free_credits === true
  } catch {
    return false
  }
}

/** Asked while `wanted` (no account is connected), and again every hour so an app left open stops promising in time. */
export function useFreeCredits(wanted: Accessor<boolean>): Accessor<boolean> {
  const [offered, { refetch }] = createResource(
    () => wanted() || undefined,
    () => askFreeCredits(),
    // With a first value, `latest` never makes the screen that reads it wait for the answer.
    { initialValue: false },
  )
  const timer = setInterval(() => wanted() && void refetch(), 60 * 60_000)
  onCleanup(() => clearInterval(timer))
  return () => wanted() && offered.latest
}
