// ATLARA: the prompt-cache chip beside the model control (CODE-21). A click opens a short panel: what the cache is worth
// now, whether switching model is safe, and (while warm) keeping it warm for a while. The core plugins
// do the work: `atlara-cache.ts` asks before a costly switch, `atlara-keep-warm.ts` refreshes the cache.

import { Show, createMemo, createSignal, onCleanup, createEffect, on } from "solid-js"
import { Popover } from "@kobalte/core/popover"
import { Button } from "@opencode/ui/button"
import { useParams } from "@solidjs/router"
import { AtlaraKeepWarm } from "@opencode/schema/atlara-keep-warm"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { cacheChip, type KeepWarm } from "./atlara-cache-chip-state"

type SessionID = Parameters<ReturnType<typeof useData>["session"]["message"]["list"]>[0]

const KEEP_WARM_MINUTES = 15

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
  const sdk = useServerSDK()
  const rpc = sdk.api.rpc(AtlaraKeepWarm.Definition)
  const sessionID = useRoutedSession()
  const [now, setNow] = createSignal(Date.now())
  const [open, setOpen] = createSignal(false)
  const [keepWarm, setKeepWarm] = createSignal<AtlaraKeepWarm.State | undefined>()
  const [busy, setBusy] = createSignal(false)

  const messages = createMemo(() => {
    const id = sessionID()
    return id ? (data.session.message.list(id) ?? []) : []
  })
  const directory = () => {
    const id = sessionID()
    return id ? data.session.get(id)?.location.directory : undefined
  }

  const chip = createMemo(() => {
    if (!sessionID()) return undefined
    const kept = keepWarm()
    const warmth: KeepWarm | undefined = kept ? { until: kept.until, warmUntil: kept.warmUntil } : undefined
    return cacheChip(messages(), now(), undefined, warmth)
  })

  const refresh = () => {
    const id = sessionID()
    const dir = directory()
    if (!id || !dir) return
    void rpc
      .get({ sessionID: id }, { location: { directory: dir } })
      .then((state) => {
        if (sessionID() === id) setKeepWarm(state)
      })
      .catch(() => undefined)
  }

  // A new session or a new reply: drop the old state and ask again.
  createEffect(
    on([sessionID, () => messages().length], () => {
      setKeepWarm(undefined)
      setNow(Date.now())
      refresh()
    }),
  )

  // A long countdown is not drawn, but an open panel stays until it is closed (a new reply restarts the clock).
  const shown = createMemo(() => {
    const state = chip()
    return state && (!state.hidden || open()) ? state : undefined
  })

  // Tick once a second while the cache is warm, also while the chip is hidden, so it appears and flips on time.
  const warm = createMemo(() => chip()?.warm === true)
  createEffect(() => {
    if (!warm()) return
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    onCleanup(() => clearInterval(timer))
  })

  // While keep-warm runs, its refreshes move the cache's clock without a new message: read it now and then.
  createEffect(() => {
    if (chip()?.keptUntil === undefined) return
    const timer = setInterval(refresh, 30_000)
    onCleanup(() => clearInterval(timer))
  })

  const toggle = async (start: boolean) => {
    const id = sessionID()
    const dir = directory()
    if (!id || !dir) return
    setBusy(true)
    try {
      const options = { location: { directory: dir } }
      const state = start
        ? await rpc.start({ sessionID: id, minutes: KEEP_WARM_MINUTES }, options)
        : await rpc.stop({ sessionID: id }, options)
      setKeepWarm(state)
      setNow(Date.now())
    } catch {
      // Keep the panel as it was; the next reply asks again.
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={shown()}>
      {(state) => (
        <Popover open={open()} onOpenChange={(next) => (setOpen(next), next && refresh())} placement="top-start" gutter={6}>
          <Popover.Trigger
            data-component="atlara-cache-chip"
            data-warm={state().warm ? "true" : "false"}
            class="flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 text-12-regular tabular-nums outline-none hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:bg-v2-overlay-simple-overlay-hover data-[expanded]:bg-v2-overlay-simple-overlay-pressed"
            classList={{
              "text-v2-text-text-faint": !state().warm,
              "text-v2-text-text-muted": state().warm,
            }}
            aria-label={`${state().label}. ${state().headline}. Click for details.`}
            onMouseDown={(event: MouseEvent) => event.preventDefault()}
          >
            <span
              aria-hidden="true"
              class="inline-block size-1.5 shrink-0 rounded-full"
              classList={{
                "bg-[var(--v2-state-fg-success)]": state().warm,
                "bg-v2-icon-icon-muted": !state().warm,
              }}
            />
            {state().label}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              data-component="atlara-cache-panel"
              class="z-50 w-[320px] rounded-[10px] bg-v2-background-bg-base p-3 text-13-regular text-v2-text-text-base shadow-[var(--v2-elevation-floating)] outline-none"
            >
              <div class="flex flex-col gap-2">
                <div class="text-13-medium">{state().headline}</div>
                <p class="text-12-regular text-v2-text-text-muted">{state().detail}</p>
                <Show when={state().warm}>
                  <div class="flex flex-col gap-1.5 border-t border-v2-border-border-base pt-2">
                    <Show
                      when={state().keptUntil !== undefined}
                      fallback={
                        <>
                          <p class="text-12-regular text-v2-text-text-muted">
                            Stepping away? Atlara Code can keep the cache warm for {KEEP_WARM_MINUTES} minutes. About
                            every 4 minutes it re-reads the cache with a one-word request, at roughly a tenth of the
                            normal input price each time. It stops after {KEEP_WARM_MINUTES} minutes, or as soon as the
                            cache is gone.
                          </p>
                          <Button
                            size="normal"
                            variant="outline"
                            data-action="atlara-keep-warm-start"
                            disabled={busy() || keepWarm()?.available === false}
                            onClick={() => void toggle(true)}
                          >
                            Keep warm for {KEEP_WARM_MINUTES} min
                          </Button>
                        </>
                      }
                    >
                      <p class="text-12-regular text-v2-text-text-muted">
                        Refreshed {keepWarm()?.refreshes ?? 0} time{keepWarm()?.refreshes === 1 ? "" : "s"} so far.
                      </p>
                      <Button
                        size="normal"
                        variant="ghost-muted"
                        data-action="atlara-keep-warm-stop"
                        disabled={busy()}
                        onClick={() => void toggle(false)}
                      >
                        Stop keeping warm
                      </Button>
                    </Show>
                  </div>
                </Show>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover>
      )}
    </Show>
  )
}
