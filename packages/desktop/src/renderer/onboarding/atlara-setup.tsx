// ATLARA: shows the two-step first launch once per install, over the app, and wires it to this window. What it
// shows is gathered while the splash is still up, so it appears complete as the splash lifts.

import {
  acceptTerms,
  AtlaraSetupDialog,
  AtlaraTermsDialog,
  ServerConnection,
  termsAccepted,
  useFreeCredits,
  useGlobal,
  useTabs,
  watchEngine,
} from "@opencode/app/desktop"
import { useDialog } from "@opencode/ui/context/dialog"
import { createEffect, createSignal, untrack } from "solid-js"
import type { ElectronAPI } from "../api-types"
import { signInInBrowser } from "./atlara-sign-in"

const CLOUD_PROVIDER = "atlara-cloud"

export function DesktopAtlaraSetup(props: { api: ElectronAPI; revealed: boolean }) {
  const global = useGlobal()
  const tabs = useTabs()
  const dialog = useDialog()
  const sidecar = ServerConnection.Key.make("sidecar")
  let asked = false
  let shown = false
  let termsShown = false
  // Asked before anything else on a first launch, and once on an update that adds it. The setup waits for it.
  const [accepted, setAccepted] = createSignal(termsAccepted(localStorage))

  const prepare = async () => {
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

    return { ctx, info, cloudConnected }
  }

  type Prepared = NonNullable<Awaited<ReturnType<typeof prepare>>>
  const [prepared, setPrepared] = createSignal<Prepared>()

  // Asked while the splash is up, and only when this first launch has no account yet.
  const freeCredits = useFreeCredits(() => prepared()?.cloudConnected === false)

  // Followed from here on, so that the first screen already knows the model when it appears.
  const engine = watchEngine(() => prepared()?.ctx.sdk)

  const show = ({ ctx, info, cloudConnected }: Prepared) =>
    void dialog.show(
      () => (
        <AtlaraSetupDialog
          engine={engine.state()}
          downloadModel={(model) => void engine.download(model)}
          chooseModel={(model) => void engine.choose(model)}
          wantModel={engine.want}
          model={info.model ?? undefined}
          pickedByAtlara={info.pickedByAtlara}
          lowEnd={info.lowEnd}
          freeCredits={freeCredits()}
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

  createEffect(() => {
    // As soon as the background service is there, which is while the splash still covers the window.
    if (asked || !global.serverCtx(sidecar)) return
    asked = true
    untrack(
      () =>
        void prepare().then(
          (ready) => setPrepared(() => ready),
          (error) => console.error("[atlara-setup] could not prepare setup", error),
        ),
    )
  })

  createEffect(() => {
    if (accepted() || termsShown || !props.revealed || !tabs.ready()) return
    termsShown = true
    untrack(() =>
      dialog.show(() => (
        <AtlaraTermsDialog
          openUrl={(url) => props.api.openExternal(url)}
          accept={() => {
            acceptTerms(localStorage)
            // Closed first: accepting lets the setup dialog show, and it must not be the one that gets closed.
            dialog.close()
            setAccepted(true)
          }}
        />
      )),
    )
  })

  createEffect(() => {
    const ready = prepared()
    if (shown || !ready || !accepted() || !props.revealed || !tabs.ready()) return
    shown = true
    untrack(() => show(ready))
  })

  return null
}
