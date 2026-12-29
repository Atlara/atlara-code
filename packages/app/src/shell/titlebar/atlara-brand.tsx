// ATLARA: the icon and name at the top of the sidebar, as in the Assistant and Share.
import { Wordmark } from "@opencode/ui/wordmark"
import iconDark from "./atlara-code-dark.png"
import icon from "./atlara-code.png"

export function AtlaraBrand() {
  return (
    <div data-slot="atlara-brand" role="img" aria-label="Atlara Code">
      <img src={icon} alt="" data-scheme="light" />
      <img src={iconDark} alt="" data-scheme="dark" />
      <Wordmark fade={false} muted={false} class="block h-auto w-[122px] min-w-0 text-v2-text-text-base" />
    </div>
  )
}
