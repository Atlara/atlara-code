// ATLARA: the prompt-cache chip beside the model control (CODE-21, phase 1). Quiet on purpose: it only states the
// cache's state; the core plugin (`atlara-cache.ts`) is what asks before a switch that would cost a lot.

import { Show, createMemo, createSignal, onCleanup, createEffect } from "solid-js"
import { Tooltip } from "@opencode/ui/tooltip"
import { useParams } from "@solidjs/router"
import { useData } from "@/runtime/server/current"
import { cacheChip } from "./atlara-cache-chip-state"

type SessionID = Parameters<ReturnType<typeof useData>["session"]["message"]["list"]>[0]

/** The routed session; composers outside a router (stories) have none and show no chip. */
function useRoutedSession(): () => SessionID | undefined {
  try {
    const params = useParams()
    return () => params.id as SessionID | undefined
  } catch {
    return () => undefined
  }
}

export function AtlaraCacheChip() {
  const data = useData()
  const sessionID = useRoutedSession()
  const [now, setNow] = createSignal(Date.now())

  const chip = createMemo(() => {
    const id = sessionID()
    if (!id) return undefined
    return cacheChip(data.session.message.list(id) ?? [], now())
  })

  // Tick once a second while the cache is warm, so the countdown moves and the chip flips to "expired" on time.
  const warm = createMemo(() => chip()?.warm === true)
  createEffect(() => {
    if (!warm()) return
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    onCleanup(() => clearInterval(timer))
  })

  // A new reply restarts the clock even when no tick is running.
  createEffect(() => {
    const id = sessionID()
    if (id) data.session.message.list(id)
    setNow(Date.now())
  })

  return (
    <Show when={chip()}>
      {(state) => (
        <Tooltip placement="top" value={state().detail}>
          <span
            data-component="atlara-cache-chip"
            data-warm={state().warm ? "true" : "false"}
            class="flex h-7 shrink-0 items-center whitespace-nowrap px-1.5 text-12-regular text-v2-text-text-faint tabular-nums"
            aria-label={`${state().label}. ${state().detail}`}
          >
            {state().label}
          </span>
        </Tooltip>
      )}
    </Show>
  )
}
