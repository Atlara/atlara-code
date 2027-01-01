// ATLARA: the account and Settings at the bottom of the sidebar, as in the Assistant and Share.
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Keybind } from "@opencode/ui/keybind"
import { Tooltip } from "@opencode/ui/tooltip"
import { For, createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ServerConnection } from "@/runtime/server/registry"
import { ServerProvider } from "@/runtime/server/current"
import { useGlobal } from "@/runtime/server/runtime"
import { useSettingsCommand } from "@/settings/command"
import { AtlaraAccountMenu, useAtlaraAccount } from "@/settings/providers/atlara-account"
import { useCommand } from "@/shell/commands/command"

export function AtlaraAccountFooter(props: { server: ServerConnection.Key | undefined; settingsOpen: boolean }) {
  const language = useLanguage()
  const command = useCommand()
  const global = useGlobal()
  const openSettings = useSettingsCommand()

  // The open session's server, or the first one where no session is open.
  const conn = () =>
    global.servers.list().find((item) => ServerConnection.key(item) === props.server) ?? global.servers.list()[0]

  const key = createMemo(() => {
    const value = conn()

    return value && ServerConnection.key(value)
  })

  return (
    <div data-slot="atlara-account">
      {/* Keyed: ServerProvider reads its server once. */}
      <Show when={key()} keyed fallback={<span class="flex-1" />}>
        {(_) => (
          <ServerProvider conn={conn()!}>
            <Account onOpenSettings={openSettings} />
          </ServerProvider>
        )}
      </Show>
      <Tooltip
        placement="top"
        class="ms-auto shrink-0"
        value={
          <>
            {language.t("sidebar.settings")}
            <Keybind keys={command.keybindParts("settings.open")} variant="neutral" />
          </>
        }
      >
        <IconButton
          type="button"
          data-action="vertical-tabs-settings"
          variant="ghost-muted"
          size="large"
          icon={<Icon name="settings-gear" />}
          aria-label={language.t("sidebar.settings")}
          aria-current={props.settingsOpen ? "page" : undefined}
          onClick={openSettings}
        />
      </Tooltip>
    </div>
  )
}

function Account(props: { onOpenSettings: () => void }) {
  const atlara = useAtlaraAccount()
  const content = () => (
    <>
      <span data-slot="atlara-account-avatar" aria-hidden="true">
        <Show when={atlara.account()?.text} fallback={<Icon name="cloud-upload" />}>
          {(text) => [...text().trim()][0]?.toLocaleUpperCase()}
        </Show>
      </span>
      <span data-slot="atlara-account-lines">
        {/* "Ann Lee · Saara": the person, and the workspace under them. */}
        <For each={atlara.text().split(" · ")}>{(line) => <bdi>{line}</bdi>}</For>
      </span>
    </>
  )

  return (
    <Show when={atlara.account()}>
      <Show
        when={atlara.account()?.text}
        fallback={
          <button type="button" data-slot="atlara-account-name" title={atlara.text()} onClick={atlara.signUp}>
            {content()}
          </button>
        }
      >
        <AtlaraAccountMenu
          trigger={{ as: "button", type: "button", "data-slot": "atlara-account-name", title: atlara.text() }}
          onOpenSettings={props.onOpenSettings}
          onSignOut={atlara.signOut}
        >
          {content()}
        </AtlaraAccountMenu>
      </Show>
    </Show>
  )
}
