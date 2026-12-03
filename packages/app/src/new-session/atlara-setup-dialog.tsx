// ATLARA: the two-step first launch. Step 1: where the AI runs (this computer, or also Atlara Cloud, connected
// in the browser or with a pasted API key). Step 2: which folder to work in; nothing is created until the developer
// chooses. It replaces OpenCode's own first launch, which created "Default Project" in Documents (often a synced
// folder) without asking.
// Everything it does goes through its props, so the desktop app wires it (renderer/onboarding/atlara-setup.tsx).

import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import { ATLARA_CLOUD_URL, ATLARA_DOWNLOAD_URL } from "./atlara-tip"
import { hasLittleRoom, syncedBy } from "./atlara-setup-rules"

export type AtlaraSetupProps = {
  /** The model Atlara Code starts with on this computer, if there is one. */
  readonly model?: string
  /** That model's context window in tokens, when Atlara reports it. */
  readonly window?: number
  readonly appInstalled: boolean
  readonly appRunning: boolean
  readonly cloudConnected: boolean
  /** Signs in through the browser. Resolves once connected; rejects with the reason; aborting cancels. */
  readonly connectBrowser: (signal: AbortSignal) => Promise<void>
  readonly connectCloud: (key: string) => Promise<"connected" | "rejected" | "unreachable">
  readonly openUrl: (url: string) => void
  readonly pickFolder: () => Promise<string | undefined>
  readonly createPracticeFolder: () => Promise<string>
  readonly openProject: (directory: string) => Promise<void>
}

export function AtlaraSetupDialog(props: AtlaraSetupProps) {
  const dialog = useDialog()
  const [step, setStep] = createSignal<1 | 2>(1)
  const [cloud, setCloud] = createSignal(true)
  const [connected, setConnected] = createSignal(props.cloudConnected)
  const [key, setKey] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [synced, setSynced] = createSignal<{ directory: string; service: string }>()
  const [waiting, setWaiting] = createSignal<AbortController>()
  const needsKey = () => cloud() && !connected()

  const stopWaiting = () => {
    waiting()?.abort()
    setWaiting(undefined)
  }
  onCleanup(stopWaiting)

  // Not `run`: the developer can still paste a key or choose this computer while the browser is open.
  const signIn = () => {
    if (busy() || waiting()) return
    const attempt = new AbortController()
    setWaiting(attempt)
    setError(undefined)
    void props.connectBrowser(attempt.signal).then(
      () => {
        if (attempt.signal.aborted) return
        setWaiting(undefined)
        setConnected(true)
        setStep(2)
      },
      (cause: unknown) => {
        if (attempt.signal.aborted) return
        setWaiting(undefined)
        setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
  }

  // One action at a time; a failure is shown in place and the developer can try again.
  const run = (work: () => Promise<void>) => {
    if (busy()) return
    setBusy(true)
    setError(undefined)
    void work()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  const next = () => {
    stopWaiting()
    if (!needsKey()) return void setStep(2)
    run(async () => {
      const result = await props.connectCloud(key().trim())
      if (result === "rejected") return void setError("Atlara Cloud didn't accept this key. Check it and try again.")
      if (result === "unreachable") return void setError("Couldn't reach Atlara Cloud. Check your connection.")
      setKey("")
      setConnected(true)
      setStep(2)
    })
  }

  const open = async (directory: string) => {
    await props.openProject(directory)
    dialog.close()
  }

  // A synced folder is offered back with a warning first, whether it was picked or created.
  const use = (find: () => Promise<string | undefined>) =>
    run(async () => {
      setSynced(undefined)
      const directory = await find()
      if (!directory) return
      const service = syncedBy(directory)
      if (service) return void setSynced({ directory, service })
      await open(directory)
    })
  const choose = () => use(props.pickFolder)

  const choice = (selected: boolean) => ({
    "flex flex-col items-start gap-1 rounded-lg border p-4 text-start": true,
    "border-v2-text-text-base": selected,
    "border-v2-border-border-muted hover:bg-v2-overlay-simple-overlay-hover": !selected,
  })

  return (
    <Dialog size="large" fit preventBackdropDismiss>
      <DialogHeader closeLabel="Skip setup">
        <DialogTitleGroup
          title={step() === 1 ? "Where should the AI run?" : "What do you want to work on?"}
          description={
            step() === 2
              ? "Step 2 of 2. Nothing is created until you choose."
              : props.appRunning
                ? "Step 1 of 2. Atlara is running on this computer."
                : props.appInstalled
                  ? "Step 1 of 2. The Atlara app is installed but not running."
                  : "Step 1 of 2. The Atlara app isn't running on this computer."
          }
        />
      </DialogHeader>
      <DialogBody>
        <div class="flex flex-col gap-3 px-4 pb-4 text-[13px] text-v2-text-text-base">
          <Switch>
            <Match when={step() === 1}>
              <button type="button" aria-pressed={cloud()} classList={choice(cloud())} onClick={() => setCloud(true)}>
                <span class="text-[14px] font-medium">This computer and Atlara Cloud (recommended)</span>
                <span class="text-v2-text-text-muted">
                  Local models have no charge per request. Pick a cloud model for bigger tasks; it uses your account
                  credits.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={!cloud()}
                classList={choice(!cloud())}
                onClick={() => {
                  stopWaiting()
                  setError(undefined)
                  setCloud(false)
                }}
              >
                <span class="text-[14px] font-medium">Only this computer</span>
                <span class="text-v2-text-text-muted">
                  {connected()
                    ? "Atlara Cloud stays connected, and is used only if you pick a cloud model."
                    : "No cloud account is connected."}
                </span>
              </button>

              <div class="flex flex-col gap-1 rounded-lg bg-v2-background-bg-layer-03 p-3">
                <Show
                  when={props.model}
                  fallback={
                    <>
                      <span class="font-medium">No model on this computer yet</span>
                      <span class="text-v2-text-text-muted">
                        {props.appInstalled
                          ? "Open the Atlara app, download a model in Models, then restart Atlara Code."
                          : "The free Atlara app picks and sets up a coding model for your computer."}
                      </span>
                      <Show when={!props.appInstalled}>
                        <div class="pt-1">
                          <Button variant="neutral" onClick={() => props.openUrl(ATLARA_DOWNLOAD_URL)}>
                            Get the free app
                          </Button>
                        </div>
                      </Show>
                    </>
                  }
                >
                  <span class="font-medium">On this computer: {props.model}</span>
                  <span class="text-v2-text-text-muted">
                    {hasLittleRoom(props.window)
                      ? "This model has little room for coding here. One with a larger window will work much better."
                      : "On a modest computer the first reply can take a few minutes."}
                  </span>
                </Show>
              </div>

              <Show when={cloud()}>
                <Show when={!connected()} fallback={<span class="text-v2-text-text-muted">Atlara Cloud is connected.</span>}>
                  <div class="flex flex-wrap items-center gap-2">
                    <Show
                      when={waiting()}
                      fallback={
                        <>
                          <Button variant="contrast" disabled={busy()} onClick={signIn}>
                            Connect in browser
                          </Button>
                          <span class="text-v2-text-text-muted">Sign in and press Allow. No key to copy.</span>
                        </>
                      }
                    >
                      <span role="status" class="text-v2-text-text-muted">
                        Waiting for you to press Allow in your browser…
                      </span>
                      <Button variant="ghost" onClick={stopWaiting}>
                        Cancel
                      </Button>
                    </Show>
                  </div>
                  <form
                    class="flex flex-col gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (key().trim()) next()
                    }}
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-v2-text-text-muted">
                        Or create an API key in your Atlara account and paste it.
                      </span>
                      <Button variant="ghost" onClick={() => props.openUrl(ATLARA_CLOUD_URL)}>
                        Open cloud.atlara.ai
                      </Button>
                    </div>
                    <TextInput
                      class="!w-full"
                      appearance="large"
                      type="password"
                      aria-label="Atlara API key"
                      placeholder="Atlara API key"
                      autocomplete="off"
                      spellcheck={false}
                      value={key()}
                      onInput={(event) => setKey(event.currentTarget.value)}
                    />
                  </form>
                </Show>
              </Show>
            </Match>

            <Match when={step() === 2}>
              <span class="text-v2-text-text-muted">
                Pick the folder that holds your code, or try Atlara Code in an empty practice folder in your home
                folder.
              </span>
              <div class="flex flex-wrap gap-2">
                <Button variant="contrast" size="large" disabled={busy()} onClick={choose}>
                  Choose folder
                </Button>
                <Button
                  variant="neutral"
                  size="large"
                  disabled={busy()}
                  onClick={() => use(props.createPracticeFolder)}
                >
                  Create practice folder
                </Button>
              </div>
              <Show when={synced()}>
                {(folder) => (
                  <div role="alert" class="flex flex-col gap-2 rounded-lg border border-v2-border-border-muted p-3">
                    <span>
                      {folder().directory} is synced by {folder().service}. Files the agent creates there are synced too.
                    </span>
                    <div class="flex flex-wrap gap-2">
                      <Button variant="neutral" disabled={busy()} onClick={() => run(() => open(folder().directory))}>
                        Use it anyway
                      </Button>
                      <Button variant="ghost" disabled={busy()} onClick={choose}>
                        Choose another
                      </Button>
                    </div>
                  </div>
                )}
              </Show>
            </Match>
          </Switch>

          <Show when={error()}>
            <span role="alert" class="text-v2-state-fg-danger">
              {error()}
            </span>
          </Show>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Show
              when={step() === 2}
              fallback={<span class="text-v2-text-text-faint">You can change this later in Settings.</span>}
            >
              <Button variant="ghost" disabled={busy()} onClick={() => setStep(1)}>
                Back
              </Button>
            </Show>
            <Show
              when={step() === 1}
              fallback={
                <Button variant="ghost" disabled={busy()} onClick={() => dialog.close()}>
                  Skip for now
                </Button>
              }
            >
              <Button variant="contrast" size="large" disabled={busy() || (needsKey() && !key().trim())} onClick={next}>
                {needsKey() ? "Connect and continue" : "Continue"}
              </Button>
            </Show>
          </div>
        </div>
      </DialogBody>
    </Dialog>
  )
}
