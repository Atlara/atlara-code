// ATLARA: the two-step first launch, a screen of its own over the whole window. Step 1: where the AI runs (this computer, or also Atlara Cloud, connected
// in the browser or with a pasted API key). Step 2: which folder to work in; nothing is created until the developer
// chooses. It replaces OpenCode's own first launch, which created "Default Project" in Documents (often a synced
// folder) without asking.
// Everything it does goes through its props, so the desktop app wires it (renderer/onboarding/atlara-setup.tsx).

import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogTitleGroup } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import { ATLARA_CLOUD_URL, atlaraInstallerUrl } from "./atlara-tip"
import { FREE_CREDITS_TEXT } from "./atlara-free-credits"
import type { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { engineNote } from "./atlara-engine-text"
import { hasLittleRoom, modelName, syncedBy } from "./atlara-setup-rules"
import "./atlara-setup.css"

export type AtlaraSetupProps = {
  /** The model Atlara Code starts with on this computer, if there is one. */
  readonly model?: string
  /** Atlara chose that model for coding (not a fallback, not the developer's own setting). */
  readonly pickedByAtlara: boolean
  /** That model's context window in tokens, when Atlara reports it. */
  readonly window?: number
  /** Under 16 GB of memory and no dedicated card: lead with signing up for Atlara Cloud. */
  readonly lowEnd?: boolean
  /** Connecting an account for the first time comes with free starter credits right now. */
  readonly freeCredits?: boolean
  /** Set when Atlara Code runs local models itself; the Atlara app is then neither needed nor mentioned. */
  readonly engine?: AtlaraEngine.State
  readonly downloadModel?: (model: string) => void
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
  const [pasting, setPasting] = createSignal(false)
  // Set by Continue: the model may only be known a moment later, while this computer is still being checked.
  const [wantsModel, setWantsModel] = createSignal(false)
  const needsCloud = () => cloud() && !connected()

  createEffect(() => {
    const engine = props.engine
    if (!wantsModel() || cloud() || !engine || !(engine.offer || engine.model)) return
    setWantsModel(false)
    if (!engine.model && engine.offer && engineNote(engine)?.action) props.downloadModel?.(engine.offer.model)
  })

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
    // Choosing only this computer is asking for its model: the note names it and its size.
    setWantsModel(!cloud())
    if (!needsCloud()) return void setStep(2)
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

  const card = (selected: boolean) => ({ "atlara-setup-card": true, "atlara-setup-card-selected": selected })

  return (
    <Dialog containerClass="atlara-setup" preventBackdropDismiss>
      <header class="atlara-setup-bar">
        <span class="atlara-setup-brand">Atlara Code</span>
        <div class="atlara-setup-bar-end">
          <span class="text-v2-text-text-muted">Step {step()} of 2</span>
          <Button variant="ghost" disabled={busy()} onClick={() => dialog.close()}>
            Skip setup
          </Button>
        </div>
      </header>
      <div class="atlara-setup-scroll">
        <div class="atlara-setup-column">
          <DialogTitleGroup
            title={step() === 1 ? "Where should the AI run?" : "What do you want to work on?"}
            description={
              step() === 2
                ? "Nothing is created until you choose."
                : props.lowEnd && !props.model && !props.engine?.model
                  ? "This computer is modest, so models in Atlara Cloud will work much better here."
                  : props.engine
                    ? "Models on this computer work offline. Atlara Cloud adds larger ones."
                    : props.appRunning
                      ? "Atlara is running on this computer."
                      : props.appInstalled
                        ? "The Atlara app is installed but not running."
                        : "The Atlara app isn't running on this computer."
            }
          />
          <Switch>
            <Match when={step() === 1}>
              <button type="button" aria-pressed={cloud()} classList={card(cloud())} onClick={() => setCloud(true)}>
                <span class="atlara-setup-card-title">
                  This computer and Atlara Cloud <span class="atlara-setup-pill">Recommended</span>
                </span>
                <Show
                  when={props.lowEnd && !props.model && !props.engine?.model}
                  fallback={
                    <>
                      <span>Local models have no charge per request.</span>
                      <span>Pick a cloud model for bigger tasks. It uses your account credits.</span>
                      <Show when={props.freeCredits && !connected()}>
                        <span>{FREE_CREDITS_TEXT}</span>
                      </Show>
                    </>
                  }
                >
                  <span>
                    {props.freeCredits && !connected()
                      ? `Fast on any computer. ${FREE_CREDITS_TEXT}`
                      : "Sign up free: no card needed, and it is fast on any computer."}
                  </span>
                  <span>You can add a model on this computer later.</span>
                </Show>
              </button>
              <button
                type="button"
                aria-pressed={!cloud()}
                classList={card(!cloud())}
                onClick={() => {
                  stopWaiting()
                  setError(undefined)
                  setPasting(false)
                  setCloud(false)
                }}
              >
                <span class="atlara-setup-card-title">Only this computer</span>
                <span>
                  {props.engine
                    ? "Works offline, with a model on this computer."
                    : "Works offline, with a model run by the free Atlara app."}
                </span>
                <span>
                  {connected()
                    ? "Atlara Cloud stays connected, and is used only if you pick a cloud model."
                    : "No cloud account is connected, so no Atlara credits are used."}
                </span>
              </button>

              <div class="atlara-setup-note">
                <Show
                  when={props.engine ? props.engine.model : props.model}
                  fallback={
                    <Show when={!props.engine} fallback={<EngineNote {...props} />}>
                      <span class="atlara-setup-note-title">
                        {props.appInstalled ? "No model on this computer yet" : "To code offline, get the Atlara app"}
                      </span>
                      <span class="text-v2-text-text-muted">
                        {props.appInstalled
                          ? "Open the Atlara app, download a model in Models, then restart Atlara Code."
                          : "It's free. Install it, download the model it recommends, then restart Atlara Code. Atlara Code runs local models through it, including if you already use Ollama."}
                      </span>
                      <Show when={props.lowEnd}>
                        <span class="text-v2-text-text-muted">
                          This computer has limited memory, so a local model will be slow. Use Atlara Cloud while
                          online.
                        </span>
                      </Show>
                      <Show when={!props.appInstalled}>
                        <div class="pt-2">
                          <Button
                            variant={cloud() ? "neutral" : "contrast"}
                            onClick={() => props.openUrl(atlaraInstallerUrl(navigator.userAgent, true))}
                          >
                            Download Atlara
                          </Button>
                        </div>
                      </Show>
                    </Show>
                  }
                >
                  {(model) => (
                    <>
                      <span class="atlara-setup-note-title" title={model()}>
                        On this computer: {modelName(model())}
                        {props.engine || props.pickedByAtlara ? ", picked by Atlara" : ""}
                      </span>
                      <span class="text-v2-text-text-muted">
                        {hasLittleRoom(props.engine ? props.engine.window : props.window)
                          ? "This model has little room for coding here. One with a larger window will work much better."
                          : "On a modest computer the first reply can take a few minutes."}
                      </span>
                    </>
                  )}
                </Show>
              </div>

              <Show when={cloud() && connected()}>
                <span class="text-v2-text-text-muted">Atlara Cloud is connected.</span>
              </Show>

              <Show when={needsCloud() && pasting()}>
                <form
                  class="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (key().trim()) next()
                  }}
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-v2-text-text-muted">Create an API key in your Atlara account and paste it.</span>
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
                  <div>
                    <Button variant="neutral" disabled={busy() || !key().trim()} onClick={next}>
                      Connect with this key
                    </Button>
                  </div>
                </form>
              </Show>

              <Show when={error()}>
                <span role="alert" class="text-v2-state-fg-danger">
                  {error()}
                </span>
              </Show>

              <div class="atlara-setup-actions">
                <span class="text-v2-text-text-muted">You can change this later in Settings.</span>
                <Show
                  when={needsCloud()}
                  fallback={
                    <Button
                      class="atlara-setup-button"
                      variant="contrast"
                      size="large"
                      disabled={busy()}
                      onClick={next}
                    >
                      Continue
                    </Button>
                  }
                >
                  <Show
                    when={waiting()}
                    fallback={
                      <Button
                        class="atlara-setup-button"
                        variant="contrast"
                        size="large"
                        disabled={busy()}
                        onClick={signIn}
                      >
                        {props.lowEnd ? "Sign up free" : "Connect my account"}
                      </Button>
                    }
                  >
                    <Button class="atlara-setup-button" variant="neutral" size="large" onClick={stopWaiting}>
                      Cancel
                    </Button>
                  </Show>
                </Show>
              </div>
              <Show when={needsCloud()}>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span role="status" class="text-v2-text-text-muted">
                    {waiting()
                      ? "Waiting for you to press Allow in your browser…"
                      : props.lowEnd
                        ? "Opens your browser: create a free account or sign in, press Allow and come back."
                        : "Opens your browser: sign in, press Allow and come back. No key to copy."}
                  </span>
                  <Show when={!pasting()}>
                    <Button variant="ghost" onClick={() => setPasting(true)}>
                      Paste an API key instead
                    </Button>
                  </Show>
                </div>
              </Show>
            </Match>

            <Match when={step() === 2}>
              <div class="atlara-setup-card atlara-setup-card-selected">
                <span class="atlara-setup-card-title">Open a project folder</span>
                <span>Pick the folder that holds your code.</span>
                <div class="pt-2">
                  <Button
                    class="atlara-setup-button"
                    variant="contrast"
                    size="large"
                    disabled={busy()}
                    onClick={choose}
                  >
                    Choose folder
                  </Button>
                </div>
              </div>
              <div class="atlara-setup-card">
                <span class="atlara-setup-card-title">Try it in a practice folder</span>
                <span>Creates an empty folder at AtlaraCode/practice in your home folder.</span>
                <div class="pt-2">
                  <Button
                    class="atlara-setup-button"
                    variant="neutral"
                    size="large"
                    disabled={busy()}
                    onClick={() => use(props.createPracticeFolder)}
                  >
                    Create practice folder
                  </Button>
                </div>
              </div>
              <Show when={!cloud() && props.engine && !props.engine.model}>
                <div class="atlara-setup-note">
                  <EngineNote {...props} />
                </div>
              </Show>
              <Show when={synced()}>
                {(folder) => (
                  <div role="alert" class="atlara-setup-note">
                    <span>
                      {folder().directory} is synced by {folder().service}. Files the agent creates there are synced
                      too.
                    </span>
                    <div class="flex flex-wrap gap-2 pt-2">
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

              <Show when={error()}>
                <span role="alert" class="text-v2-state-fg-danger">
                  {error()}
                </span>
              </Show>

              <div class="atlara-setup-actions">
                <Button
                  class="atlara-setup-button"
                  variant="neutral"
                  size="large"
                  disabled={busy()}
                  onClick={() => {
                    setError(undefined)
                    setStep(1)
                  }}
                >
                  Back
                </Button>
                <span class="text-v2-text-text-muted">
                  A OneDrive or Dropbox folder is pointed out before it opens.
                </span>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </Dialog>
  )
}

function EngineNote(props: AtlaraSetupProps) {
  const note = () => engineNote(props.engine)
  return (
    <>
      <span class="atlara-setup-note-title">{note()?.title}</span>
      <span class="text-v2-text-text-muted" role="status">
        {note()?.text}
      </span>
      <Show when={props.lowEnd && note()?.action}>
        <span class="text-v2-text-text-muted">
          This computer has limited memory, so a local model will be slow. Use Atlara Cloud while online.
        </span>
      </Show>
      <Show when={note()?.action}>
        {(action) => (
          <div class="pt-2">
            <Button
              variant="neutral"
              onClick={() => {
                const offer = props.engine?.offer
                if (offer) props.downloadModel?.(offer.model)
              }}
            >
              {action()}
            </Button>
          </div>
        )}
      </Show>
    </>
  )
}
