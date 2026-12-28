import { createUniqueId, For, type ComponentProps } from "solid-js"
import { ATLARA_LETTERS, CODE_LETTERS, WORDMARK_VIEW_BOX } from "./letters"

// ATLARA: "atlara code" in the lettering the Assistant and Share use (was OpenCode's block letters).
export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  const letters = (paths: string[]) => (
    <For each={paths}>{(path) => <path pathLength={props.outline ? 1 : undefined} d={path} />}</For>
  )

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={WORDMARK_VIEW_BOX}
      fill="none"
      classList={{
        [props.class ?? ""]: !!props.class,
        "overflow-visible [&_path]:[vector-effect:non-scaling-stroke]": props.outline,
      }}
    >
      <g opacity={props.muted === false ? 1 : 0.16} mask={props.fade === false ? undefined : `url(#${mask})`}>
        <g
          fill={props.outline ? "none" : "currentColor"}
          stroke={props.outline ? "currentColor" : undefined}
          stroke-width={props.outline ? 1 : undefined}
        >
          {letters(ATLARA_LETTERS)}
          <g class={props.outline ? undefined : "fill-v2-text-text-accent"}>{letters(CODE_LETTERS)}</g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="2362" height="300">
          <rect width="2362" height="300" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="0" y1="150" x2="0" y2="300" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
