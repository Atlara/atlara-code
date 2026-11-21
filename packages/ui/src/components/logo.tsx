import { type ComponentProps } from "solid-js"

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 16 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path data-slot="logo-logo-mark-shadow" d="M12 16H4V8H12V16Z" fill="var(--icon-weak-base)" />
      <path data-slot="logo-logo-mark-o" d="M12 4H4V16H12V4ZM16 20H0V0H16V20Z" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M60 80H20V40H60V80Z" fill="var(--icon-base)" />
      <path d="M60 20H20V80H60V20ZM80 100H0V0H80V100Z" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 294 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      {/* ATLARA: "atlara code" on OpenCode's 6px grid (was "opencode", 234 wide). */}
      <g>
        <path d="M18 30H6V24H18V30Z" fill="var(--icon-weak-base)" />
        <path d="M0 6H24V36H0V18H18V12H0V6ZM18 24H6V30H18V24Z" fill="var(--icon-base)" />
        <path d="M48 30H42V12H48V30Z" fill="var(--icon-weak-base)" />
        <path d="M36 0H42V6H48V12H42V30H54V36H36V12H30V6H36V0Z" fill="var(--icon-base)" />
        <path d="M78 30H72V6H78V30Z" fill="var(--icon-weak-base)" />
        <path d="M66 0H72V30H78V36H66V0Z" fill="var(--icon-base)" />
        <path d="M108 30H96V24H108V30Z" fill="var(--icon-weak-base)" />
        <path d="M90 6H114V36H90V18H108V12H90V6ZM108 24H96V30H108V24Z" fill="var(--icon-base)" />
        <path d="M144 18H126V12H144V18Z" fill="var(--icon-weak-base)" />
        <path d="M120 6H144V12H126V36H120V6Z" fill="var(--icon-base)" />
        <path d="M168 30H156V24H168V30Z" fill="var(--icon-weak-base)" />
        <path d="M150 6H174V36H150V18H168V12H150V6ZM168 24H156V30H168V24Z" fill="var(--icon-base)" />
        <path d="M204 30H186V18H204V30Z" fill="var(--icon-weak-base)" />
        <path d="M204 12H186V30H204V36H180V6H204V12Z" fill="var(--icon-strong-base)" />
        <path d="M228 30H216V18H228V30Z" fill="var(--icon-weak-base)" />
        <path d="M228 12H216V30H228V12ZM234 36H210V6H234V36Z" fill="var(--icon-strong-base)" />
        <path d="M258 30H246V18H258V30Z" fill="var(--icon-weak-base)" />
        <path d="M258 12H246V30H258V12ZM264 36H240V6H258V0H264V36Z" fill="var(--icon-strong-base)" />
        <path d="M294 24V30H276V24H294Z" fill="var(--icon-weak-base)" />
        <path d="M294 24H276V30H294V36H270V6H294V24ZM276 18H288V12H276V18Z" fill="var(--icon-strong-base)" />
      </g>
    </svg>
  )
}
