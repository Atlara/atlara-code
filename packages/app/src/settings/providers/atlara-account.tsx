// ATLARA: who Atlara Code is connected to, for the account line on Home and at the bottom of the sidebar.
import { useDialog } from "@opencode/ui/context/dialog"
import { createMemo } from "solid-js"
import { useFreeCredits } from "@/new-session/atlara-free-credits"
import { useIntegrations } from "@/providers/catalog/integrations"
import { accountLine } from "./accounts"

/** Reads the server around it. `account` is undefined until the server has said whether an account is connected. */
export function useAtlaraAccount(onSignUp: () => void) {
  const integrations = useIntegrations(() => undefined)
  const account = createMemo<ReturnType<typeof accountLine>>((previous) => accountLine(integrations.list(), previous))
  const dialog = useDialog()
  const signedOut = () => account() !== undefined && !account()?.text
  const freeCredits = useFreeCredits(signedOut)

  return {
    account,
    text: () => account()?.text ?? (freeCredits() ? "Connect for free credits" : "Sign up free"),
    // The free credits come with connecting from here; signing up on the website alone does not give them.
    signUp: () => {
      if (!freeCredits()) return onSignUp()
      void import("@/providers/connect/dialog").then((x) => {
        const controller = x.useProviderConnectController()
        controller.select("atlara-cloud")
        void dialog.show(() => <x.DialogConnectProvider controller={controller} defaultLocation standalone />)
      })
    },
  }
}
