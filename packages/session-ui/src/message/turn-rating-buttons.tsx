// ATLARA: thumbs up/down in a finished turn's footer (CODE-21). Shown only under a host `TurnRatingProvider` and for
// replies whose provider it accepts; a second press on the chosen thumb clears the rating.

import { createSignal, For, Show } from "solid-js"
import { IconButton } from "@opencode/ui/icon-button"
import { Tooltip } from "@opencode/ui/tooltip"
import { useTurnRating, type TurnRating } from "../context/turn-rating"

const THUMB =
  "M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"

function Thumb(props: { down: boolean; filled: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill={props.filled ? "currentColor" : "none"}
      fill-opacity={props.filled ? 0.25 : undefined}
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style={props.down ? { transform: "scale(1, -1)" } : undefined}
    >
      <path d={THUMB} />
    </svg>
  )
}

export function TurnRatingButtons(props: { messageID: string; providerID: string }) {
  const host = useTurnRating()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)

  const press = (value: Exclude<TurnRating, "">) => {
    if (!host || busy()) return
    const next = host.rating(props.messageID) === value ? "" : value
    setBusy(true)
    setFailed(false)
    void host
      .rate(props.messageID, next)
      .then((ok) => setFailed(!ok))
      .catch(() => setFailed(true))
      .finally(() => setBusy(false))
  }

  const label = (value: "up" | "down") => {
    if (failed()) return "Could not send the rating. Try again."
    if (host?.rating(props.messageID) === value) return "Rated. Press again to clear."
    return value === "up"
      ? "Good answer: helps Atlara route requests like this"
      : "Poor answer: helps Atlara route requests like this"
  }

  return (
    <Show when={host?.available(props.providerID)}>
      <span data-slot="text-part-rating" style={{ display: "inline-flex" }}>
        <For each={["up", "down"] as const}>
          {(value) => (
            <Tooltip appearance="compact" value={label(value)} placement="top" gutter={4}>
              <IconButton
                icon={<Thumb down={value === "down"} filled={host?.rating(props.messageID) === value} />}
                size="small"
                variant="ghost-muted"
                disabled={busy()}
                aria-pressed={host?.rating(props.messageID) === value}
                aria-label={value === "up" ? "Good answer" : "Poor answer"}
                onMouseDown={(event: MouseEvent) => event.preventDefault()}
                onClick={() => press(value)}
              />
            </Tooltip>
          )}
        </For>
      </span>
    </Show>
  )
}
