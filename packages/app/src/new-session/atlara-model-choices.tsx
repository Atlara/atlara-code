// ATLARA: the edit icon next to the name of the model for this computer. It lists what the developer can have instead
// (words: atlara-engine-text.ts).

import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Menu } from "@opencode/ui/menu"
import type { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { For, Show } from "solid-js"
import { CodingLevel } from "@/providers/models/atlara-coding-level"
import { engineChoices } from "./atlara-engine-text"

export function AtlaraModelChoices(props: {
  readonly engine: AtlaraEngine.State | undefined
  readonly onChoose: (model: string) => void
}) {
  const choices = () => engineChoices(props.engine)
  return (
    <Show when={choices().length > 1}>
      <Menu gutter={6} modal={false} placement="bottom-start">
        <Menu.Trigger
          as={IconButton}
          type="button"
          variant="ghost-muted"
          size="small"
          class="pointer-events-auto shrink-0"
          icon={<Icon name="edit" />}
          aria-label="Choose another model for this computer"
          title="Choose another model for this computer"
        />
        <Menu.Portal>
          <Menu.Content>
            <Menu.Group>
              <Menu.GroupLabel>Model on this computer</Menu.GroupLabel>
              <Menu.RadioGroup
                value={choices().find((item) => item.current)?.model}
                onChange={(model: string) => props.onChoose(model)}
              >
                <For each={choices()}>
                  {(item) => (
                    <Menu.RadioItem value={item.model} closeOnSelect style={{ height: "auto" }}>
                      <span class="flex min-w-60 items-center gap-6 py-1">
                        <span class="flex flex-1 flex-col">
                          <span>{item.name}</span>
                          <span class="text-[12px] text-v2-text-text-muted">{item.note}</span>
                        </span>
                        <CodingLevel level={item.coding} />
                      </span>
                    </Menu.RadioItem>
                  )}
                </For>
              </Menu.RadioGroup>
            </Menu.Group>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </Show>
  )
}
