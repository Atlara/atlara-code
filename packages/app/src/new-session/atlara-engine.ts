// ATLARA: follows the models Atlara Code runs on this computer (`atlara.engine` RPC, core/src/plugin/atlara-engine.ts).

import { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { createEffect, createSignal, onCleanup } from "solid-js"
import type { useServerSDK } from "@/runtime/server/client"
import { engineNote } from "./atlara-engine-text"

type SDK = Pick<ReturnType<typeof useServerSDK>, "api">

const BUSY_POLL_MS = 1_500
const POLL_MS = 15_000

/** A server that has not answered this often does not have the plugin. */
const GIVEN_UP = 10

// Setup, Home and the model picker each follow the engine. What one of them learns or starts, the others ask about at
// once; otherwise Home goes on offering a download that setup has already begun until its next question.
const watchers = new Set<() => void>()
const tellOthers = (self: () => void) => watchers.forEach((ask) => ask !== self && ask())

/** `state` is undefined where local models come from the Atlara app; `known` is false until that is certain. */
export function watchEngine(
  sdk: () => SDK | undefined,
  /** False where another view already starts the download that follows signing up. */
  follow = true,
) {
  const [state, setState] = createSignal<AtlaraEngine.State>()
  const [known, setKnown] = createSignal(false)
  const [wanted, setWanted] = createSignal(false)
  // Why the last request to download was refused. The engine keeps no record of it, so later answers do not say.
  let refused: string | undefined
  let look: () => void = () => {}
  let ask: () => void = () => {}
  const rpc = () => sdk()?.api.rpc(AtlaraEngine.Definition)
  const show = (next: AtlaraEngine.State) => {
    // Signed up while the app was open: the model follows by itself, as it does after signing up in setup.
    if (follow && state()?.phase === "account" && next.phase !== "account") setWanted(true)
    const found = !state()?.offer && Boolean(next.offer)
    setState(next.phase === "off" ? undefined : refused && !next.error ? { ...next, error: refused } : next)
    setKnown(true)
    if (found) tellOthers(ask)
  }

  createEffect(() => {
    const client = rpc()
    if (!client) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // A server that has just started has not loaded its plugins, and an older one never answers: ask less often then.
    let failures = 0
    // Only the latest question counts, so asking early never leaves two rounds of questions running.
    let latest = 0
    const tick = () => {
      const asked = ++latest
      clearTimeout(timer)
      void client.get({}).then(
        (next) => {
          if (stopped || asked !== latest) return
          failures = 0
          show(next)
          if (next.phase === "off") return
          const busy =
            next.phase === "preparing" ||
            (next.phase === "account" && wanted()) ||
            next.downloads.some((item) => item.state === "downloading")
          timer = setTimeout(tick, busy ? BUSY_POLL_MS : POLL_MS)
        },
        () => {
          if (stopped || asked !== latest) return
          if (++failures === GIVEN_UP) setKnown(true)
          timer = setTimeout(tick, failures < GIVEN_UP ? BUSY_POLL_MS : POLL_MS)
        },
      )
    }
    ask = tick
    watchers.add(tick)
    tick()
    // Timers stand still in a hidden window, so what it showed may be long out of date when it is seen again.
    const shown = () => document.visibilityState === "visible" && tick()
    document.addEventListener("visibilitychange", shown)
    look = () => {
      clearTimeout(timer)
      timer = setTimeout(tick, BUSY_POLL_MS)
    }
    onCleanup(() => {
      stopped = true
      look = () => {}
      watchers.delete(tick)
      document.removeEventListener("visibilitychange", shown)
      clearTimeout(timer)
    })
  })

  const request = async (method: "download" | "choose", model: string) => {
    refused = undefined
    const next = await rpc()
      ?.[method]({ model })
      .catch(() => undefined)
    refused = next?.error
    if (next) show(next)
    look()
    tellOthers(ask)
  }
  const download = (model: string) => request("download", model)

  createEffect(() => {
    const engine = state()
    if (!wanted() || !engine || !(engine.offer || engine.model)) return
    setWanted(false)
    if (!engine.model && engine.offer && engineNote(engine)?.action) void download(engine.offer.model)
  })

  return {
    state,
    known,
    download,
    /** Has another of the offered models answer, downloading it when it is not here. */
    choose: (model: string) => request("choose", model),
    /** Downloads the model that suits this computer once it is known, unless there is one already. */
    want: (value: boolean) => {
      setWanted(value)
      look()
    },
  }
}
