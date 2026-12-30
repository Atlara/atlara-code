// ATLARA: what the developer sees when a ChatGPT or Claude plan runs out: a card with the ways to go on, a line while
// the Session waits for the plan, and a line once the plan is back. The core plugin (`atlara-plan-limit.ts`) notices the
// limit and carries out the choice; this shows its state and sends the choice.

import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js"
import { AtlaraPlanLimit } from "@opencode/schema/atlara-plan-limit"
import { Button } from "@opencode/ui/button"
import { Checkbox } from "@opencode/ui/checkbox"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { makeEventListener } from "@solid-primitives/event-listener"
import { atlaraInstallerUrl } from "@/new-session/atlara-tip"
import { modelName } from "@/new-session/atlara-setup-rules"
import type { ModelSelection } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { useSettings } from "@/settings/model"
import { useCommand } from "@/shell/commands/command"
import { showToast } from "@/shell/notifications/toast"
import { useWorkspaceLocation } from "@/workspaces/location"
import { planLimitOptions, repeats, selectedOption, type PlanLimitOption } from "./atlara-plan-limit-options"
import { Grow } from "./spring-height"
import "./atlara-plan-limit.css"

const PLAN_NAMES: Readonly<Record<AtlaraPlanLimit.Plan, string>> = { chatgpt: "ChatGPT", claude: "Claude" }
const ICONS = {
  computer: "monitor",
  cloud: "cloud",
  wait: "clock",
  connect: "cloud",
  setup: "download",
  other: "models",
} as const satisfies Record<PlanLimitOption, string>
/** How often a shown state looks at the clock, to notice that the plan is back. */
const TICK_MS = 15_000
/** A pick changes the model around the moment the picker closes. */
const PICK_SETTLE_MS = 500
const RETRY_MS = 2_000
const RETRIES = 15

export function AtlaraPlanLimitPanel(props: {
  sessionID: string | undefined
  selection: () => ModelSelection | undefined
}) {
  const sdk = useServerSDK()
  const rpc = sdk.api.rpc(AtlaraPlanLimit.Definition)
  const location = useWorkspaceLocation()
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()
  const dialog = useDialog()
  const command = useCommand()
  const [state, setState] = createSignal<AtlaraPlanLimit.State | null>(null)
  const [now, setNow] = createSignal(Date.now())
  const [busy, setBusy] = createSignal(false)
  /** The model shown when the developer went to pick another one; a different one is their pick. */
  const [picking, setPicking] = createSignal<string>()

  const options = () => ({ location: { directory: location().directory } })

  let retry: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(retry))
  const refresh = (left = RETRIES) => {
    clearTimeout(retry)
    const id = props.sessionID
    if (!id) return
    void rpc.get({ sessionID: id }, options()).then(
      (value) => {
        if (props.sessionID !== id) return
        setNow(Date.now())
        setState(value)
      },
      // A server that has just started answers before it has loaded its plugins.
      () => {
        if (props.sessionID === id && left > 0) retry = setTimeout(refresh, RETRY_MS, left - 1)
      },
    )
  }

  createEffect(
    on(
      () => [props.sessionID, sdk.connection.status()] as const,
      ([id], previous) => {
        if (id !== previous?.[0]) {
          setState(null)
          setPicking(undefined)
        }
        refresh()
      },
    ),
  )
  onCleanup(
    rpc.events.on("changed", (event) => {
      if (event.data.sessionID === props.sessionID) refresh()
    }),
  )
  // A model or an account may have been set up in the meantime, in another window.
  makeEventListener(window, "focus", () => state()?.phase === "asking" && refresh())

  createEffect(() => {
    if (state()?.resetsAt === undefined) return
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    onCleanup(() => clearInterval(timer))
  })

  /** Sends one action at a time and shows the state it leaves. */
  const send = async (action: (sessionID: string) => Promise<AtlaraPlanLimit.State | null>) => {
    const id = props.sessionID
    if (!id || busy()) return
    setBusy(true)
    await action(id)
      .then(
        (value) => {
          if (props.sessionID === id) setState(value)
        },
        (error: unknown) =>
          showToast({
            title: language.t("common.requestFailed"),
            description: error instanceof Error ? error.message : String(error),
          }),
      )
      .finally(() => setBusy(false))
  }

  const currentModel = () => {
    const model = props.selection()?.current()
    return model && { providerID: model.provider.id, modelID: model.id }
  }
  const modelKey = () => {
    const model = currentModel()
    return model && `${model.providerID}/${model.modelID}`
  }
  createEffect(
    on(modelKey, (key) => {
      const model = currentModel()
      if (!picking() || !model || key === picking()) return
      setPicking(undefined)
      void send((sessionID) => rpc.pick({ sessionID, ...model }, options()))
    }),
  )

  // Closing the picker without a pick ends it: a model changed later, from the composer, must not start the task.
  createEffect(
    on(
      () => !!dialog.active,
      (open, wasOpen) => {
        if (open || !wasOpen || !picking()) return
        const timer = setTimeout(() => setPicking(undefined), PICK_SETTLE_MS)
        onCleanup(() => clearTimeout(timer))
      },
    ),
  )

  const act = (option: PlanLimitOption, always: boolean) => {
    if (repeats(option)) {
      return void send(async (sessionID) => {
        const next = await rpc.choose({ sessionID, choice: option }, options())
        if (next?.phase === "asking")
          showToast({
            title: language.t("session.planLimit.unavailable.title"),
            description: language.t("session.planLimit.unavailable.description"),
          })
        else if (always) settings.general.setPlanLimit(option)
        return next
      })
    }
    if (option === "setup")
      return platform.openExternal(atlaraInstallerUrl(navigator.userAgent, platform.platform === "desktop"))
    if (option === "other") {
      setPicking(modelKey())
      return command.trigger("model.choose")
    }
    void import("@/providers/connect/dialog").then((x) => {
      const controller = x.useProviderConnectController()
      controller.select("atlara-cloud")
      // No `selection`: signing in must not move the Session yet. The card then offers Atlara Cloud with its cost.
      void dialog.show(() => (
        <x.DialogConnectProvider
          controller={controller}
          directory={location().directory}
          standalone
          onConnected={() => refresh()}
        />
      ))
    })
  }

  const asking = createMemo(() => {
    const value = state()
    return value?.phase === "asking" ? value : undefined
  })
  // Keeps the card's content while it closes. The card itself is keyed by the limit, so a refresh updates it in place
  // instead of building a new one, which would forget what the developer picked.
  const shown = createMemo<AtlaraPlanLimit.State | undefined>((previous) => asking() ?? previous)
  const limitKey = () => {
    const value = asking()
    return value && `${props.sessionID}:${value.resetsAt}`
  }
  const waiting = createMemo(() => {
    const value = state()
    return value?.phase === "waiting" ? value : undefined
  })
  const returned = createMemo(() => {
    const value = state()
    return value?.phase === "continued" && value.resetsAt !== undefined && value.resetsAt <= now() ? value : undefined
  })

  return (
    <>
      <Grow when={limitKey()} fade card>
        {(_) => (
          <PlanLimitCard
            limit={shown()!}
            busy={busy()}
            onChoose={act}
            onDismiss={() => void send((sessionID) => rpc.dismiss({ sessionID }, options()))}
          />
        )}
      </Grow>
      <Grow when={waiting()} fade class="relative z-0">
        {(limit) => (
          <Tray
            name="waiting"
            title={language.t("session.planLimit.waiting.title", { plan: PLAN_NAMES[limit.plan] })}
            description={language.t("session.planLimit.waiting.description", {
              time: formatReset(language.locale(), limit.resetsAt ?? now(), now()),
            })}
          >
            <Button
              data-action="plan-limit-change"
              size="small"
              variant="neutral"
              disabled={busy()}
              onClick={() => void send((sessionID) => rpc.reopen({ sessionID }, options()))}
            >
              {language.t("session.planLimit.waiting.change")}
            </Button>
          </Tray>
        )}
      </Grow>
      <Grow when={returned()} fade class="relative z-0">
        {(limit) => (
          <Tray
            name="returned"
            title={language.t("session.planLimit.returned.title", { plan: PLAN_NAMES[limit.plan] })}
            description={language.t(`session.planLimit.returned.${limit.on ?? "other"}`)}
          >
            <Button
              data-action="plan-limit-stay"
              size="small"
              variant="ghost-muted"
              disabled={busy()}
              onClick={() => void send((sessionID) => rpc.dismiss({ sessionID }, options()))}
            >
              {language.t("session.planLimit.returned.stay")}
            </Button>
            <Button
              data-action="plan-limit-back"
              size="small"
              variant="neutral"
              disabled={busy()}
              onClick={() => void send((sessionID) => rpc.back({ sessionID }, options()))}
            >
              {language.t("session.planLimit.returned.switch")}
            </Button>
          </Tray>
        )}
      </Grow>
    </>
  )
}

/** "4:10 PM" today, with the date on any other day. */
function formatReset(locale: string, at: number, now: number) {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString()
  return new Intl.DateTimeFormat(
    locale,
    sameDay ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
  ).format(at)
}

function PlanLimitCard(props: {
  limit: AtlaraPlanLimit.State
  busy: boolean
  onChoose: (option: PlanLimitOption, always: boolean) => void
  onDismiss: () => void
}) {
  const language = useLanguage()
  const [picked, setPicked] = createSignal<PlanLimitOption>()
  const [always, setAlways] = createSignal(false)
  const rows = new Map<PlanLimitOption, HTMLButtonElement>()
  const plan = () => PLAN_NAMES[props.limit.plan]
  const list = createMemo(() => planLimitOptions(props.limit))
  const selected = createMemo<PlanLimitOption | null | undefined>(
    (previous) => selectedOption(previous, picked(), list()),
    null,
  )
  const time = () =>
    props.limit.resetsAt === undefined ? undefined : formatReset(language.locale(), props.limit.resetsAt, Date.now())

  const summary = () => {
    const back = time()
    const { files, steps } = props.limit
    const changed = files > 0 ? language.plural("session.planLimit.safe.files", files) : ""
    const left = steps > 0 ? language.plural("session.planLimit.safe.steps", steps) : ""
    return [
      back
        ? language.t("session.planLimit.back", { time: back })
        : language.t("session.planLimit.noReset", { plan: plan() }),
      changed && left
        ? language.t("session.planLimit.safe.both", { files: changed.replace(/\.$/, ""), steps: left })
        : changed || left,
    ]
      .filter(Boolean)
      .join(" ")
  }

  const title = (option: PlanLimitOption) => language.t(`session.planLimit.${option}.title`, { plan: plan() })
  const description = (option: PlanLimitOption) => {
    if (option === "computer")
      return language.t(
        props.limit.computer?.fits ? "session.planLimit.computer.description" : "session.planLimit.computer.shorten",
        { model: modelName((props.limit.computer?.model ?? "").replace(/:latest$/, "")) },
      )
    if (option === "cloud") {
      const credits = props.limit.cloud?.credits
      return credits === undefined
        ? language.t("session.planLimit.cloud.description")
        : language.t("session.planLimit.cloud.estimate", { credits })
    }
    if (option === "wait") return language.t("session.planLimit.wait.description", { time: time() ?? "" })
    return language.t(`session.planLimit.${option}.description`)
  }
  const action = () => {
    const option = selected()
    return !option || repeats(option)
      ? language.t("session.planLimit.continue")
      : language.t(`session.planLimit.${option}.action`)
  }

  const canRepeat = () => {
    const option = selected()
    return !option || repeats(option)
  }

  const select = (option: PlanLimitOption | undefined) => {
    if (!option) return
    setPicked(option)
    rows.get(option)?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const all = list().options
    const at = all.findIndex((item) => item === selected())
    const next = { ArrowDown: all[(at + 1) % all.length], ArrowUp: all[(at - 1 + all.length) % all.length] }[event.key]
    const option = next ?? all[Number(event.key) - 1]
    if (!option) return
    event.preventDefault()
    select(option)
  }
  // The number keys also work before anything is clicked, but never while the developer types somewhere.
  makeEventListener(window, "keydown", (event) => {
    if (event.defaultPrevented || document.activeElement !== document.body || !/^[1-9]$/.test(event.key)) return
    onKeyDown(event)
  })

  return (
    <section data-component="atlara-plan-limit" aria-label={language.t("session.planLimit.title", { plan: plan() })}>
      <h3 data-slot="plan-limit-title">{language.t("session.planLimit.title", { plan: plan() })}</h3>
      <p data-slot="plan-limit-summary">{summary()}</p>
      <div data-slot="plan-limit-options" role="radiogroup" onKeyDown={onKeyDown}>
        <For each={list().options}>
          {(option, index) => (
            <button
              ref={(el) => {
                rows.set(option, el)
                onCleanup(() => rows.delete(option))
              }}
              type="button"
              role="radio"
              data-slot="plan-limit-option"
              data-option={option}
              aria-checked={selected() === option}
              tabIndex={(selected() ?? list().options[0]) === option ? 0 : -1}
              onClick={() => setPicked(option)}
              onDblClick={() => !props.busy && props.onChoose(option, always() && repeats(option))}
            >
              <Icon name={ICONS[option]} />
              <span data-slot="plan-limit-option-text">
                <span data-slot="plan-limit-option-title">
                  {title(option)}
                  <Show when={list().suggested === option}>
                    <span data-slot="plan-limit-suggested">{language.t("session.planLimit.suggested")}</span>
                  </Show>
                </span>
                <span data-slot="plan-limit-option-description">{description(option)}</span>
              </span>
              <kbd aria-hidden="true">{index() + 1}</kbd>
            </button>
          )}
        </For>
      </div>
      <div data-slot="plan-limit-footer">
        <Show when={canRepeat()} fallback={<span />}>
          <Checkbox appearance="compact" checked={always()} onChange={setAlways}>
            {language.t("session.planLimit.always")}
          </Checkbox>
        </Show>
        <div data-slot="plan-limit-actions">
          <Button
            data-action="plan-limit-dismiss"
            variant="ghost-muted"
            disabled={props.busy}
            onClick={props.onDismiss}
          >
            {language.t("session.planLimit.notNow")}
          </Button>
          <Button
            data-action="plan-limit-continue"
            variant="contrast"
            disabled={props.busy || !selected()}
            onClick={() => {
              const option = selected()
              if (option) props.onChoose(option, always() && repeats(option))
            }}
          >
            {action()}
          </Button>
        </div>
      </div>
    </section>
  )
}

// A line joined to the top of the composer, like the queue and Go's limit.
function Tray(props: { name: string; title: string; description: string; children: JSX.Element }) {
  return (
    <div data-component="atlara-plan-limit-tray" data-name={props.name} role="status">
      <div data-slot="plan-limit-tray-text">
        <strong>{props.title}</strong> {props.description}
      </div>
      <div data-slot="plan-limit-actions">{props.children}</div>
    </div>
  )
}
