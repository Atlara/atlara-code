// ATLARA: how well a model codes, written as code: <0> to <5>. Atlara sets the level (the catalogue's `coding_level`); a
// model it has not rated shows nothing.

import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"

export function CodingLevel(props: { readonly level: number | undefined }) {
  const language = useLanguage()
  const label = () => language.t("model.coding.level", { level: props.level ?? 0 })
  return (
    <Show when={props.level !== undefined}>
      <span
        data-slot="atlara-coding-level"
        role="img"
        aria-label={label()}
        title={label()}
        class="shrink-0 font-mono text-[12px] text-v2-text-text-faint"
      >
        {"<"}
        <span class="px-px font-[600] text-v2-text-text-base">{props.level}</span>
        {">"}
      </span>
    </Show>
  )
}
