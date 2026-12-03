// ATLARA: shows the two-step first launch once per install, over the app, and wires it to this window.

import { AtlaraSetupDialog, ServerConnection, useGlobal, useServers, useTabs } from "@opencode/app/desktop"
import { useDialog } from "@opencode/ui/context/dialog"
import { createEffect, untrack } from "solid-js"
import type { ElectronAPI } from "../api-types"
import { signInInBrowser } from "./atlara-sign-in"

const CLOUD_PROVIDER = "atlara-cloud"

export function DesktopAtlaraSetup(props: { api: ElectronAPI; revealed: boolean }) {
  const servers = useServers()
  const global = useGlobal()
  const tabs = useTabs()
  const dialog = useDialog()
  const sidecar = ServerConnection.Key.make("sidecar")
  let started = false

  const start = async () => {
    // Asked first: main shows setup to one window per run, so only a window that can show it should ask.
    const ctx = global.serverCtx(sidecar)
    if (!ctx) return
    const info = await props.api.getAtlaraSetup()
    if (!info.show) return
    // If the connections can't be read, setup still shows and offers to connect.
    await ctx.data.location
      .syncInfo()
      .then(() => ctx.data.location.integration.sync(ctx.data.location.default()))
      .catch((error) => console.warn("[atlara-setup] could not read connections", error))
    const cloudConnected =
      info.cloudKeyProvided ||
      (ctx.data.location.integration.list(undefined) ?? []).some(
        (item) => item.id === CLOUD_PROVIDER && item.connections.length > 0,
      )

    void dialog.show(
      () => (
        <AtlaraSetupDialog
          model={info.model ?? undefined}
          window={info.window ?? undefined}
          appInstalled={info.appInstalled}
          appRunning={info.appRunning}
          cloudConnected={cloudConnected}
          connectBrowser={(signal) =>
            signInInBrowser(ctx.sdk.api.integration.oauth, (url) => props.api.openExternal(url), signal)
          }
          connectCloud={async (key) => {
            const checked = await props.api.checkAtlaraCloudKey(key)
            if (checked !== "ok") return checked
            await ctx.sdk.api.integration.connect.key({ integrationID: CLOUD_PROVIDER, key })
            return "connected"
          }}
          openUrl={(url) => props.api.openExternal(url)}
          pickFolder={async () => {
            const picked = await props.api.openDirectoryPicker({ title: "Choose your project folder" })
            return (Array.isArray(picked) ? picked[0] : picked) ?? undefined
          }}
          createPracticeFolder={() => props.api.createAtlaraPracticeFolder()}
          openProject={async (directory) => {
            await ctx.projects.add(directory)
            await Promise.all([
              ctx.data.location.provider.sync({ directory }),
              ctx.data.location.model.sync({ directory }),
            ])
            await tabs.newDraft({ server: sidecar, directory })
          }}
        />
      ),
      // Finished, skipped or closed: not shown again. Quitting in the middle asks again at the next start.
      () => void props.api.finishAtlaraSetup(),
    )
  }

  createEffect(() => {
    if (started || !props.revealed || !tabs.ready()) return
    if (!servers.list.some((server) => ServerConnection.key(server) === sidecar)) return
    started = true
    untrack(() => void start().catch((error) => console.error("[atlara-setup] could not show setup", error)))
  })

  return null
}
