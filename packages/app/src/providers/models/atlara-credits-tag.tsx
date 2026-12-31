// ATLARA: which Atlara Cloud models need credits, for the model picker. Auto uses them too, but goes on with free
// models when they run out, so it comes first in its group and says so. Whether credits are gone is what Atlara's last answer said (`atlara-credits.ts` in
// core); until then the other models only say that they use credits.

import { createResource, Show, type Accessor } from "solid-js"
import { AtlaraCredits } from "@opencode/schema/atlara-credits"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useWorkspaceLocation } from "@/workspaces/location"
import { costLevel, creditsNeed, type CreditsNeed } from "./atlara-credits-need"

type Item = { id: string; provider: { id: string } }

const UNKNOWN: AtlaraCredits.State = { out: false }

type Credits = { need: CreditsNeed; level?: string }

/** Reads the credits state and cost levels once, when the picker opens. No answer reads as not known. */
export function createCreditsNeed(models: Accessor<ReadonlyArray<Item>>) {
  const sdk = useServerSDK()
  const location = useWorkspaceLocation()
  const rpc = sdk.api.rpc(AtlaraCredits.Definition)
  const [out] = createResource(
    () => models().some((item) => creditsNeed(item, false) !== undefined) && location().directory,
    (directory) =>
      rpc.get({}, { location: { directory } }).then(
        (state) => state,
        () => UNKNOWN,
      ),
    // With a first value, `latest` never makes the picker wait for the answer.
    { initialValue: UNKNOWN },
  )
  return (item: Item): Credits | undefined => {
    const need = creditsNeed(item, out.latest.out)
    return need && { need, level: costLevel(out.latest.levels?.[item.id]) }
  }
}

/** What a model costs next to the others. Without a level, or when credits are gone, it says so in words. */
export function CreditsTag(props: { credits: Credits | undefined }) {
  const language = useLanguage()
  const label = (level: string) => language.t("model.credits.level", { level: level.length })
  return (
    <Show when={props.credits}>
      {(credits) => (
        <Show
          when={credits().need === "uses" && credits().level}
          fallback={
            <span
              data-slot="atlara-credits-tag"
              class={`ms-auto shrink-0 text-[12px] ${credits().need === "auto" || credits().need === "free" ? "text-v2-text-text-base" : "text-v2-text-text-faint"}`}
            >
              {language.t(`model.credits.${credits().need}`)}
            </span>
          }
        >
          {(level) => (
            <span
              data-slot="atlara-credits-tag"
              role="img"
              aria-label={label(level())}
              title={label(level())}
              class="ms-auto shrink-0 text-[12px] font-[530] tracking-[0.5px] text-v2-text-text-accent"
            >
              {level()}
            </span>
          )}
        </Show>
      )}
    </Show>
  )
}
