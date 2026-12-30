// ATLARA: which Atlara Cloud models need credits, for the model picker. Auto uses them too, but goes on with free
// models when they run out, so it comes first in its group and says so. Whether credits are gone is what Atlara's last answer said (`atlara-credits.ts` in
// core); until then the other models only say that they use credits.

import { createResource, Show, type Accessor } from "solid-js"
import { AtlaraCredits } from "@opencode/schema/atlara-credits"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useWorkspaceLocation } from "@/workspaces/location"
import { creditsNeed, type CreditsNeed } from "./atlara-credits-need"

type Item = { id: string; provider: { id: string } }

/** Reads the credits state once, when the picker opens. No answer reads as not known. */
export function createCreditsNeed(models: Accessor<ReadonlyArray<Item>>) {
  const sdk = useServerSDK()
  const location = useWorkspaceLocation()
  const rpc = sdk.api.rpc(AtlaraCredits.Definition)
  const [out] = createResource(
    () => models().some((item) => creditsNeed(item, false) !== undefined) && location().directory,
    (directory) =>
      rpc.get({}, { location: { directory } }).then(
        (state) => state.out,
        () => false,
      ),
    // With a first value, `latest` never makes the picker wait for the answer.
    { initialValue: false },
  )
  return (item: Item) => creditsNeed(item, out.latest)
}

export function CreditsTag(props: { need: CreditsNeed | undefined }) {
  const language = useLanguage()
  return (
    <Show when={props.need}>
      {(need) => (
        <span
          data-slot="atlara-credits-tag"
          class={`shrink-0 text-[12px] ${need() === "auto" || need() === "free" ? "text-v2-text-text-base" : "text-v2-text-text-faint"}`}
        >
          {language.t(`model.credits.${need()}`)}
        </span>
      )}
    </Show>
  )
}
