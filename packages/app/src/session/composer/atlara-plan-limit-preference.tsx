// ATLARA: keeps Settings > "When a plan runs out" the same on every connected server; the latest choice wins. The servers act on it by themselves,
// because Sessions that are not on screen run out as well, so this runs for as long as the app does.

import { createEffect, For, onCleanup } from "solid-js"
import { AtlaraPlanLimit } from "@opencode/schema/atlara-plan-limit"
import { ServerConnection } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { useSettings } from "@/settings/model"

const RETRY_MS = 5_000
/** After a minute the server probably lacks this plugin, but a choice must still reach one that loads it late. */
const SLOW_RETRY_MS = 60_000

export function AtlaraPlanLimitPreference() {
  const global = useGlobal()
  return <For each={global.servers.list().map(ServerConnection.key)}>{(server) => <Sync server={server} />}</For>
}

function Sync(props: { server: ServerConnection.Key }) {
  const global = useGlobal()
  const settings = useSettings()

  createEffect(() => {
    const sdk = global.serverCtx(props.server)?.sdk
    if (sdk?.connection.status() !== "connected") return
    const rpc = sdk.api.rpc(AtlaraPlanLimit.Definition)
    const preference = { preference: settings.general.planLimit(), at: settings.general.planLimitAt() }
    // A server that has just started has not loaded its plugins yet, and one without this plugin never answers.
    let timer: ReturnType<typeof setTimeout> | undefined
    let left = 12
    let done = false
    const send = () =>
      void rpc.syncPreference(preference).then(
        (latest) => {
          if (!done && latest.at > preference.at) settings.general.adoptPlanLimit(latest)
        },
        () => {
          if (!done) timer = setTimeout(send, left-- > 0 ? RETRY_MS : SLOW_RETRY_MS)
        },
      )
    send()
    onCleanup(() => {
      done = true
      clearTimeout(timer)
    })
  })

  return null
}
