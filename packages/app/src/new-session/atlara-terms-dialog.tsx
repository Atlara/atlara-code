// ATLARA: asks once, before the first launch screens, and says it in one sentence with both documents linked.
// Continuing is the acceptance; there is no other choice to make here, so the only button is Continue.

import { Button } from "@opencode/ui/button"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { ATLARA_PRIVACY_URL, ATLARA_TERMS_URL } from "./atlara-terms"

export type AtlaraTermsProps = {
  readonly openUrl: (url: string) => void
  readonly accept: () => void
}

export function AtlaraTermsDialog(props: AtlaraTermsProps) {
  const link = (url: string, label: string) => (
    <a
      href={url}
      class="underline"
      onClick={(event) => {
        // The window must not navigate away; the document opens in the browser.
        event.preventDefault()
        props.openUrl(url)
      }}
    >
      {label}
    </a>
  )
  return (
    <Dialog fit preventBackdropDismiss>
      <DialogHeader hideClose>
        <DialogTitleGroup
          title="Welcome to Atlara Code"
          description={
            <>
              By continuing, you agree to our {link(ATLARA_PRIVACY_URL, "privacy policy")} and{" "}
              {link(ATLARA_TERMS_URL, "terms of service")}.
            </>
          }
        />
      </DialogHeader>
      <DialogFooter>
        <Button variant="contrast" size="large" autofocus onClick={props.accept}>
          Continue
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
