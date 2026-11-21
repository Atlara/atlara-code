import { createUniqueId, type ComponentProps } from "solid-js"

export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 830.7692 129"
      fill="none"
      classList={{
        [props.class ?? ""]: !!props.class,
        "overflow-visible [&_path]:[vector-effect:non-scaling-stroke]": props.outline,
      }}
    >
      <g opacity={props.muted === false ? 1 : 0.6} class="[[data-color-scheme=dark]_&]:opacity-100">
        <g mask={props.fade === false ? undefined : `url(#${mask})`}>
          <g
            opacity={props.muted === false ? 1 : 0.16 * 0.7}
            fill={props.outline ? "none" : "currentColor"}
            stroke={props.outline ? "currentColor" : undefined}
            stroke-width={props.outline ? 1 : undefined}
          >
            {/* ATLARA: "atlara code" (was "opencode", 720 wide), same grid scaled by 720/234. */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M0 18H73.8462V110.1429H0V54.8571H55.3846V36.4286H0V18ZM55.3846 73.2857H18.4615V91.7143H55.3846V73.2857Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M110.7692 0H129.2308V18H147.6923V36.4286H129.2308V91.7143H147.6923V110.1429H110.7692V36.4286H92.3077V18H110.7692V0Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M166.1538 0H184.6154V91.7143H203.0769V110.1429H166.1538V0Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M221.5385 18H295.3846V110.1429H221.5385V54.8571H276.9231V36.4286H221.5385V18ZM276.9231 73.2857H240V91.7143H276.9231V73.2857Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M313.8462 18H369.2308V36.4286H332.3077V110.1429H313.8462V18Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M387.6923 18H461.5385V110.1429H387.6923V54.8571H443.0769V36.4286H387.6923V18ZM443.0769 73.2857H406.1538V91.7143H443.0769V73.2857Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M553.8462 36.4286H498.4615V91.7143H553.8462V110.1429H480V18H553.8462V36.4286Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M627.6923 36.4286H590.7692V91.7143H627.6923V36.4286ZM646.1538 110.1429H572.3077V18H646.1538V110.1429Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M720 36.4286H683.0769V91.7143H720V36.4286ZM738.4615 110.1429H664.6154V18H720V0H738.4615V110.1429Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M830.7692 73.2857H775.3846V91.7143H830.7692V110.1429H756.9231V18H830.7692V73.2857ZM775.3846 54.8571H812.3077V36.4286H775.3846V54.8571Z"
            />
          </g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="830.7692" height="129">
          <rect width="830.7692" height="129" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="415.3846" y1="68" x2="415.3846" y2="129" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
