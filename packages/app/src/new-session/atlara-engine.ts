// ATLARA: follows the models Atlara Code runs on this computer (`atlara.engine` RPC, core/src/plugin/atlara-engine.ts).

import { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { createEffect, createSignal, onCleanup } from "solid-js"
import type { useServerSDK } from "@/runtime/server/client"

type SDK = Pick<ReturnType<typeof useServerSDK>, "api">

const BUSY_POLL_MS = 1_500
const POLL_MS = 15_000

/** A server that has not answered this often does not have the plugin. */
const GIVEN_UP = 10

/** `state` is undefined where local models come from the Atlara app; `known` is false until that is certain. */
export function watchEngine(sdk: () => SDK | undefined) {
  const [state, setState] = createSignal<AtlaraEngine.State>()
  const [known, setKnown] = createSignal(false)
  let look: () => void = () => {}
  const rpc = () => sdk()?.api.rpc(AtlaraEngine.Definition)
  const show = (next: AtlaraEngine.State) => {
    setState(next.phase === "off" ? undefined : next)
    setKnown(true)
  }

  createEffect(() => {
    const client = rpc()
    if (!client) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // A server that has just started has not loaded its plugins, and an older one never answers: ask less often then.
    let failures = 0
    const tick = () =>
      void client.get({}).then(
        (next) => {
          if (stopped) return
          failures = 0
          show(next)
          if (next.phase === "off") return
          const busy = next.phase === "preparing" || next.downloads.some((item) => item.state === "downloading")
          timer = setTimeout(tick, busy ? BUSY_POLL_MS : POLL_MS)
        },
        () => {
          if (stopped) return
          if (++failures === GIVEN_UP) setKnown(true)
          timer = setTimeout(tick, failures < GIVEN_UP ? BUSY_POLL_MS : POLL_MS)
        },
      )
    tick()
    look = () => {
      clearTimeout(timer)
      timer = setTimeout(tick, BUSY_POLL_MS)
    }
    onCleanup(() => {
      stopped = true
      look = () => {}
      clearTimeout(timer)
    })
  })

  return {
    state,
    known,
    download: async (model: string) => {
      const next = await rpc()
        ?.download({ model })
        .catch(() => undefined)
      if (next) show(next)
      look()
    },
  }
}
