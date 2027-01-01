// ATLARA: the model picker's first line while a model on this computer is being offered or downloaded, so it is not
// just missing from the list (words: new-session/atlara-engine-text.ts).

import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Show, type JSX } from "solid-js"
import type { EngineRow } from "@/new-session/atlara-engine-text"
import { useLanguage } from "@/runtime/i18n/language"

export function AtlaraEngineRow(props: {
  row: EngineRow
  /** Shown next to the model's name. */
  choices: JSX.Element
  onDownload: (model: string) => void
  onSignIn: () => void
}) {
  const language = useLanguage()
  return (
    <div data-slot="atlara-engine-row">
      <div data-slot="atlara-engine-row-header">
        {language.t("model.group.local")} · {language.t("model.group.local.note")}
      </div>
      <div data-slot="atlara-engine-row-body">
        <Icon name="download" class="shrink-0 text-v2-icon-icon-muted" />
        <span class="shrink-0">{props.row.name}</span>
        {props.choices}
        <span class="ms-auto min-w-0 truncate text-[12px] text-v2-text-text-muted" title={props.row.status}>
          {props.row.status}
        </span>
        <Show when={props.row.action}>
          {(action) => (
            <Button
              size="small"
              variant="neutral"
              class="shrink-0"
              onClick={() => {
                const next = action()
                if ("download" in next) return props.onDownload(next.download)
                props.onSignIn()
              }}
            >
              {action().label}
            </Button>
          )}
        </Show>
      </div>
    </div>
  )
}
