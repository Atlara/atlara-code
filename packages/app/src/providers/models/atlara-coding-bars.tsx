// ATLARA: how well a model codes, as five bars. Atlara sets the level (the catalogue's `coding_level`); a model it has
// not rated shows nothing.

import { For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"

const BARS = [1, 2, 3, 4, 5]

export function CodingBars(props: { readonly level: number | undefined }) {
  const language = useLanguage()
  const label = () => language.t("model.coding.level", { level: props.level ?? 0 })
  return (
    <Show when={props.level !== undefined}>
      <span
        data-slot="atlara-coding-bars"
        role="img"
        aria-label={label()}
        title={label()}
        class="inline-flex h-3.5 shrink-0 items-end gap-0.5"
      >
        <For each={BARS}>
          {(bar) => (
            <span
              class="w-[3px] rounded-[1px]"
              classList={{
                "bg-v2-text-text-accent": bar <= (props.level ?? 0),
                "bg-v2-border-border-strong": bar > (props.level ?? 0),
              }}
              style={{ height: `${4 + bar * 2}px` }}
            />
          )}
        </For>
      </span>
    </Show>
  )
}
