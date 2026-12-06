// ATLARA: what the splash shows under the Atlara Code name: what Atlara Code is for, what the window is waiting
// for, and one thing Atlara Code can do.

import { createSignal, onCleanup } from "solid-js"

const TIPS = [
  "Your code stays on your computer unless you choose a cloud model.",
  "With a model on your computer, Atlara Code works offline.",
  "New sessions start in Plan: nothing is changed until you approve.",
  "Type /import to carry on a conversation from Claude Code or Codex.",
]

const TIP_MS = 6_000

export function AtlaraSplashNote(props: { status: string }) {
  const [tip, setTip] = createSignal(Math.floor(Math.random() * TIPS.length))
  const timer = setInterval(() => setTip((current) => (current + 1) % TIPS.length), TIP_MS)
  onCleanup(() => clearInterval(timer))

  return (
    <div class="flex flex-col items-center gap-6 px-6 text-center">
      <div class="flex flex-col items-center gap-1">
        <span class="text-[18px] font-medium text-v2-text-text-base">Local-first AI coding</span>
        <span class="text-[14px] text-v2-text-text-muted">Private by default. Works offline. Cloud when you need more power.</span>
      </div>
      <span role="status" class="text-[14px] text-v2-text-text-muted">
        {props.status}
      </span>
      <span class="max-w-[420px] rounded-lg bg-v2-background-bg-layer-03 px-4 py-3 text-[13px] text-v2-text-text-base">
        {TIPS[tip()]}
      </span>
    </div>
  )
}
