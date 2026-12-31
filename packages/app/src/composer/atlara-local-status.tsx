// ATLARA: a status line above the composer while the model on this computer works on a request and no reply text has
// arrived yet: waiting, loading, or reading the request with how far it has got. The core plugin
// (`atlara-local-progress.ts`) reads it from what runs the model; this only asks it and shows the words
// (`atlara-local-status-text.ts`).

import { Show, createEffect, createSignal, onCleanup } from "solid-js"
import { useParams } from "@solidjs/router"
import { AtlaraLocalProgress } from "@opencode/schema/atlara-local-progress"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { localStatusLine } from "./atlara-local-status-text"

type SessionID = Parameters<ReturnType<typeof useData>["session"]["message"]["list"]>[0]

/** Asked often while a request runs, rarely otherwise (a new request shows within this). */
const ACTIVE_POLL_MS = 1_500
const IDLE_POLL_MS = 3_000

function useRoutedSession(): () => SessionID | undefined {
  try {
    const params = useParams()
    return () => params.id as SessionID | undefined
  } catch {
    return () => undefined
  }
}

export function AtlaraLocalStatus() {
  const data = useData()
  const sdk = useServerSDK()
  const rpc = sdk.api.rpc(AtlaraLocalProgress.Definition)
  const sessionID = useRoutedSession()
  const [state, setState] = createSignal<AtlaraLocalProgress.State | undefined>()

  createEffect(() => {
    const id = sessionID()
    setState(undefined)
    if (!id) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      const directory = data.session.get(id)?.location.directory
      const next = () => {
        if (!stopped) timer = setTimeout(tick, state()?.active ? ACTIVE_POLL_MS : IDLE_POLL_MS)
      }
      if (!directory) return next()
      void rpc
        .get({ sessionID: id }, { location: { directory } })
        .then((value) => {
          if (!stopped && sessionID() === id) setState(value)
        })
        .catch(() => undefined)
        .finally(next)
    }
    tick()
    onCleanup(() => {
      stopped = true
      if (timer) clearTimeout(timer)
    })
  })

  return (
    <Show when={localStatusLine(state())}>
      {(line) => (
        <div
          data-component="atlara-local-status"
          role="status"
          aria-live="polite"
          class="flex flex-col gap-1 px-1 text-12-regular text-v2-text-text-muted"
        >
          <div class="flex items-center gap-2">
            <span
              aria-hidden="true"
              class="inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-v2-icon-icon-muted"
            />
            <span class="tabular-nums">{line().text}</span>
          </div>
          <Show when={line().percent !== undefined}>
            <div class="h-1 w-full overflow-hidden rounded-full bg-v2-overlay-simple-overlay-hover">
              <div class="h-full bg-v2-icon-icon-muted" style={{ width: `${line().percent}%` }} />
            </div>
          </Show>
          <Show when={line().hint}>
            <span class="text-v2-text-text-faint">{line().hint}</span>
          </Show>
        </div>
      )}
    </Show>
  )
}
