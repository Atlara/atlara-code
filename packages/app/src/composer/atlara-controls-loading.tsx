// ATLARA: stands in for the Plan/Build and model pickers until this folder's agents and models have loaded. Without it
// the composer simply had no pickers for as long as that took, with nothing to say they were coming.

import { Show, createSignal, onCleanup } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"

/** Most folders load faster than this; showing the line for a moment would only flicker. */
const SHOW_AFTER_MS = 400

export function AtlaraControlsLoading() {
  const language = useLanguage()
  const [shown, setShown] = createSignal(false)
  const timer = setTimeout(() => setShown(true), SHOW_AFTER_MS)
  onCleanup(() => clearTimeout(timer))

  return (
    <div
      data-component="atlara-controls-loading"
      role="status"
      class="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 text-12-regular text-v2-text-text-faint"
    >
      <Show when={shown()}>
        <span aria-hidden="true" class="inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-v2-icon-icon-muted" />
        <span>
          {language.t("common.loading")}
          {language.t("common.loading.ellipsis")}
        </span>
      </Show>
    </div>
  )
}
