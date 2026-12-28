// ATLARA: the splash's content, laid out like the Assistant's: the icon and name, what Atlara Code is for, how it
// works, and what the window is waiting for.

import { Icon } from "@opencode/ui/icon"
import { Wordmark } from "@opencode/ui/wordmark"
import { For, Show } from "solid-js"
import atlaraIconDark from "./atlara-code-dark.png"
import atlaraIcon from "./atlara-code.png"

const STEPS = [
  { icon: "checklist", label: "Plans the change" },
  { icon: "check", label: "You approve" },
  { icon: "shield", label: "Checks its work" },
] as const

export function AtlaraSplash(props: { status: string }) {
  return (
    <div class="flex max-w-full flex-col items-center gap-6 px-6 text-center">
      <div class="flex max-w-full items-center gap-3.5" role="img" aria-label="Atlara Code">
        <img src={atlaraIcon} alt="" data-slot="splash-icon" data-scheme="light" class="size-19 shrink-0" />
        <img src={atlaraIconDark} alt="" data-slot="splash-icon" data-scheme="dark" class="size-19 shrink-0" />
        <Wordmark fade={false} muted={false} class="block h-auto w-75 min-w-0 text-v2-text-text-base" />
      </div>
      <div class="flex flex-col items-center gap-2">
        <span class="text-[23px] leading-[30px] font-semibold tracking-[-0.02em] text-v2-text-text-base">
          Vibe code anywhere, even offline.
        </span>
        <span class="text-[14px] leading-[22px] text-v2-text-text-muted">
          A local-first AI coding agent. Bring in the cloud when you want more.
        </span>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-3.5 text-[13px] font-medium text-v2-text-text-base">
        <For each={STEPS}>
          {(step, index) => (
            <>
              <Show when={index() > 0}>
                <Icon name="arrow-right" class="text-v2-icon-icon-muted" />
              </Show>
              <span data-slot="splash-step">
                <Icon name={step.icon} />
                {step.label}
              </span>
            </>
          )}
        </For>
      </div>
      <div data-slot="splash-progress" aria-hidden="true" />
      <span role="status" class="text-[13px] text-v2-text-text-muted">
        {props.status}
      </span>
    </div>
  )
}
