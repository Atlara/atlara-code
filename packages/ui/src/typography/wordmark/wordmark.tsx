import { createUniqueId, type ComponentProps } from "solid-js"

export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 904.6154 129"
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
              d="M110.7692 0H129.2308V18H147.6923V36.4286H129.2308V91.7143H166.1538V110.1429H110.7692V36.4286H92.3077V18H110.7692V0Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M203.0769 0H221.5385V91.7143H240V110.1429H203.0769V0Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M276.9231 18H350.7692V110.1429H276.9231V54.8571H332.3077V36.4286H276.9231V18ZM332.3077 73.2857H295.3846V91.7143H332.3077V73.2857Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M369.2308 18H443.0769V36.4286H387.6923V110.1429H369.2308V18Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M461.5385 18H535.3846V110.1429H461.5385V54.8571H516.9231V36.4286H461.5385V18ZM516.9231 73.2857H480V91.7143H516.9231V73.2857Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M627.6923 36.4286H572.3077V91.7143H627.6923V110.1429H553.8462V18H627.6923V36.4286Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M701.5385 36.4286H664.6154V91.7143H701.5385V36.4286ZM720 110.1429H646.1538V18H720V110.1429Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M793.8462 36.4286H756.9231V91.7143H793.8462V36.4286ZM812.3077 110.1429H738.4615V18H793.8462V0H812.3077V110.1429Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M904.6154 73.2857H849.2308V91.7143H904.6154V110.1429H830.7692V18H904.6154V73.2857ZM849.2308 54.8571H886.1538V36.4286H849.2308V54.8571Z"
            />
          </g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="904.6154" height="129">
          <rect width="904.6154" height="129" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="452.3077" y1="68" x2="452.3077" y2="129" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
