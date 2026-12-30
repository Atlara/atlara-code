// ATLARA: the card shown when Atlara Cloud credits run low or out, or a model was refused for them. The core plugin
// (`atlara-credits.ts`) asks it as a form; the question dock takes a choice and then Submit, and offers to type an answer
// nobody reads, so here every choice is a button that answers at once.

import { createMemo, For, Show } from "solid-js"
import type { FormInfo, LocationRef } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { LinkedText } from "@opencode/session-ui/linked-text"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { createElicitationDock } from "./elicitation-controller"
import "../composer/atlara-plan-limit.css"

export const isCreditsForm = (request: FormInfo) => request.metadata?.kind === "atlara.credits"

export function AtlaraCreditsDock(props: { request: FormInfo & { location?: LocationRef }; onSubmit: () => void }) {
  const dock = createElicitationDock({
    sdk: useServerSDK(),
    forms: useData().session.form,
    language: useLanguage(),
    request: () => props.request,
    onSubmit: props.onSubmit,
  })
  const field = createMemo(() =>
    dock
      .fields()
      .flatMap((item) => (item.type === "string" && item.options?.length ? [item] : []))
      .at(0),
  )
  const options = () => field()?.options ?? []
  const primary = () => options().find((option) => option.value === props.request.metadata?.primary)
  // The last choice changes nothing, so it sits with the buttons.
  const leave = () => options().at(-1)
  const links = () => options().filter((option) => option !== primary() && option !== leave())

  const answer = (value: string) => {
    const key = field()?.key
    if (!key) return
    dock.setText(key, value)
    dock.reply()
  }

  return (
    <section
      data-component="atlara-plan-limit"
      data-name="credits"
      data-prevent-autofocus
      aria-label={props.request.title}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.key !== "Escape") return
        event.preventDefault()
        dock.dismiss()
      }}
    >
      <h3 data-slot="plan-limit-title">{props.request.title}</h3>
      <p data-slot="plan-limit-summary" class="whitespace-pre-line">
        <LinkedText text={field()?.description ?? ""} />
      </p>
      <div data-slot="plan-limit-options">
        <For each={links()}>
          {(option) => (
            <button
              type="button"
              data-slot="plan-limit-option"
              disabled={dock.busy()}
              onClick={() => answer(option.value)}
            >
              <span data-slot="plan-limit-option-text">
                <span data-slot="plan-limit-option-title">{option.label}</span>
                <span data-slot="plan-limit-option-description">{option.description}</span>
              </span>
            </button>
          )}
        </For>
      </div>
      <div data-slot="plan-limit-footer">
        <span />
        <div data-slot="plan-limit-actions">
          <Show when={leave()}>
            {(option) => (
              <Button variant="ghost-muted" disabled={dock.busy()} onClick={() => answer(option().value)}>
                {option().label}
              </Button>
            )}
          </Show>
          <Show when={primary()}>
            {(option) => (
              <Button
                data-action="credits-continue"
                variant="contrast"
                disabled={dock.busy()}
                onClick={() => answer(option().value)}
              >
                {option().label}
              </Button>
            )}
          </Show>
        </div>
      </div>
    </section>
  )
}
