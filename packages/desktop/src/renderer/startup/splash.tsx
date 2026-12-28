import { onCleanup, onMount } from "solid-js"
import { AtlaraSplash } from "./atlara-splash"
import "./splash.css"

// ATLARA: one splash for every start, a fresh install included (OpenCode drew its wordmark's outline there).
export function LoadingSplash(props: {
  deep: boolean
  drawingPaused: boolean
  status: string
  onDrawStart: () => void
  onDrawEnd: () => void
}) {
  // The first-launch preview holds the splash until its drawing ends. Nothing is drawn here, so it ends as soon as the
  // window is visible and focused.
  onMount(() => {
    if (!props.drawingPaused) return

    const start = () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return
      props.onDrawStart()
      props.onDrawEnd()
    }

    window.addEventListener("focus", start)
    document.addEventListener("visibilitychange", start)
    start()
    onCleanup(() => {
      window.removeEventListener("focus", start)
      document.removeEventListener("visibilitychange", start)
    })
  })

  return (
    <div
      data-component="startup-splash"
      class="h-dvh w-screen flex flex-col items-center justify-center"
      classList={{
        "bg-v2-background-bg-deep": props.deep,
        "bg-v2-background-bg-base": !props.deep,
      }}
    >
      <AtlaraSplash status={props.status} />
    </div>
  )
}
