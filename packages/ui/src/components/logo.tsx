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
      viewBox="0 0 270 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      {/* ATLARA: "atlara code" on OpenCode's 6px grid (was "opencode", 234 wide); t, l and r are narrower so the spacing stays even. */}
      <g>
        <path d="M18 30H6V24H18V30Z" fill="var(--icon-weak-base)" />
        <path d="M0 6H24V36H0V18H18V12H0V6ZM18 24H6V30H18V24Z" fill="var(--icon-base)" />
        <path d="M48 30H42V12H48V30Z" fill="var(--icon-weak-base)" />
        <path d="M36 0H42V6H48V12H42V30H48V36H36V12H30V6H36V0Z" fill="var(--icon-base)" />
        <path d="M66 30H60V6H66V30Z" fill="var(--icon-weak-base)" />
        <path d="M54 0H60V30H66V36H54V0Z" fill="var(--icon-base)" />
        <path d="M90 30H78V24H90V30Z" fill="var(--icon-weak-base)" />
        <path d="M72 6H96V36H72V18H90V12H72V6ZM90 24H78V30H90V24Z" fill="var(--icon-base)" />
        <path d="M120 18H108V12H120V18Z" fill="var(--icon-weak-base)" />
        <path d="M102 6H120V12H108V36H102V6Z" fill="var(--icon-base)" />
        <path d="M144 30H132V24H144V30Z" fill="var(--icon-weak-base)" />
        <path d="M126 6H150V36H126V18H144V12H126V6ZM144 24H132V30H144V24Z" fill="var(--icon-base)" />
        <path d="M180 30H162V18H180V30Z" fill="var(--icon-weak-base)" />
        <path d="M180 12H162V30H180V36H156V6H180V12Z" fill="var(--icon-strong-base)" />
        <path d="M204 30H192V18H204V30Z" fill="var(--icon-weak-base)" />
        <path d="M204 12H192V30H204V12ZM210 36H186V6H210V36Z" fill="var(--icon-strong-base)" />
        <path d="M234 30H222V18H234V30Z" fill="var(--icon-weak-base)" />
        <path d="M234 12H222V30H234V12ZM240 36H216V6H234V0H240V36Z" fill="var(--icon-strong-base)" />
        <path d="M270 24V30H252V24H270Z" fill="var(--icon-weak-base)" />
        <path d="M270 24H252V30H270V36H246V6H270V24ZM252 18H264V12H252V18Z" fill="var(--icon-strong-base)" />
      </g>
    </svg>
  )
}
