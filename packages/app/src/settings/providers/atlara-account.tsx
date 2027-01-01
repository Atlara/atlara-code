// ATLARA: who Atlara Code is connected to, for the account line on Home and at the bottom of the sidebar.
import { useDialog } from "@opencode/ui/context/dialog"
import { Menu } from "@opencode/ui/menu"
import { createMemo, type ComponentProps, type JSX } from "solid-js"
import { useFreeCredits } from "@/new-session/atlara-free-credits"
import { useIntegrations } from "@/providers/catalog/integrations"
import { useLanguage } from "@/runtime/i18n/language"
import { useProviderAccountActions } from "./account-actions"
import { accountLine, providerAccounts } from "./accounts"

const ATLARA = "atlara-cloud"

/** Reads the server around it. `account` is undefined until the server has said whether an account is connected. */
export function useAtlaraAccount() {
  const integrations = useIntegrations(() => undefined)
  const account = createMemo<ReturnType<typeof accountLine>>((previous) => accountLine(integrations.list(), previous))
  const dialog = useDialog()
  const signedOut = () => account() !== undefined && !account()?.text
  const freeCredits = useFreeCredits(signedOut)
  const actions = useProviderAccountActions(() => undefined)

  return {
    account,
    text: () => account()?.text ?? (freeCredits() ? "Connect for free credits" : "Sign up or sign in"),
    /** Removes the account in use from this computer; sessions and other providers stay. */
    signOut: () => {
      const accounts = providerAccounts(integrations.list().find((item) => item.id === ATLARA))
      const active = accounts[0]
      if (!active) return
      void actions.remove({
        integrationID: ATLARA,
        provider: "Atlara Cloud",
        account: active,
        final: accounts.length === 1,
      })
    },
    // Signing up on the website alone would not connect the account here.
    signUp: () => {
      void import("@/providers/connect/dialog").then((x) => {
        const controller = x.useProviderConnectController()
        controller.select(ATLARA)
        void dialog.show(() => <x.DialogConnectProvider controller={controller} defaultLocation standalone />)
      })
    },
  }
}

/** The account's name, which opens a menu with Settings and Sign out. `trigger` is what the name looks like. */
export function AtlaraAccountMenu(props: {
  readonly trigger: ComponentProps<typeof Menu.Trigger>
  readonly onOpenSettings: () => void
  readonly onSignOut: () => void
  readonly children: JSX.Element
}) {
  const language = useLanguage()
  return (
    <Menu gutter={6} modal={false} placement="top-start">
      <Menu.Trigger {...props.trigger}>{props.children}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content>
          <Menu.Item onSelect={props.onOpenSettings}>{language.t("sidebar.settings")}</Menu.Item>
          <Menu.Separator />
          <Menu.Item onSelect={props.onSignOut}>Sign out</Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}
