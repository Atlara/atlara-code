import { createEffect, For, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { prefersReducedMotion } from "@opencode/ui/motion"

// ATLARA: "atlara code"
const target = ["a", "t", "l", "a", "r", "a", "c", "o", "d", "e"] as const

// Letters have their own widths (t, l and r are narrow), so a slot only cycles through letters of its own width.
const WIDTH: Record<string, number> = { a: 24, t: 18, l: 12, r: 18, c: 24, o: 24, d: 24, e: 24 }
const X = [0, 30, 54, 72, 102, 126, 156, 186, 216, 246]
const pick = (index: number) => {
  const same = Object.keys(WIDTH).filter((letter) => WIDTH[letter] === WIDTH[target[index]])
  return same[Math.floor(Math.random() * same.length)]
}

export function AnimatedWordmark(props: { active: boolean }) {
  const [state, setState] = createStore<{ letters: string[] }>({ letters: [...target] })
  const timers = new Set<ReturnType<typeof setTimeout>>()

  createEffect(
    on(
      () => props.active,
      (active) => {
        timers.forEach(clearTimeout)
        timers.clear()

        if (!active || prefersReducedMotion()) {
          setState("letters", [...target])

          return
        }

        const starts = target.map((_, index) => pick(index))
        const settles = target.map(() => 6 + Math.floor(Math.random() * 8))
        const last = Math.max(...settles)
        setState("letters", starts)

        Array.from({ length: last }, (_, index) => index + 1).forEach((tick) => {
          const timer = setTimeout(() => {
            setState(
              "letters",
              target.map((letter, index) => (tick >= settles[index] ? letter : pick(index))),
            )
            timers.delete(timer)
          }, tick * 75)

          timers.add(timer)
        })
      },
    ),
  )

  onCleanup(() => timers.forEach(clearTimeout))

  return (
    <svg class="settings-about-wordmark" viewBox="0 0 270 42" aria-hidden="true">
      <defs>
        <symbol id="settings-about-letter-a" viewBox="0 0 24 42">
          <path class="settings-about-letter-shadow" d="M18 30H6V24H18V30Z" />
          <path d="M0 6H24V36H0V18H18V12H0V6ZM18 24H6V30H18V24Z" />
        </symbol>
        <symbol id="settings-about-letter-t" viewBox="0 0 18 42">
          <path class="settings-about-letter-shadow" d="M18 30H12V12H18V30Z" />
          <path d="M6 0H12V6H18V12H12V30H18V36H6V12H0V6H6V0Z" />
        </symbol>
        <symbol id="settings-about-letter-l" viewBox="0 0 12 42">
          <path class="settings-about-letter-shadow" d="M12 30H6V6H12V30Z" />
          <path d="M0 0H6V30H12V36H0V0Z" />
        </symbol>
        <symbol id="settings-about-letter-r" viewBox="0 0 18 42">
          <path class="settings-about-letter-shadow" d="M18 18H6V12H18V18Z" />
          <path d="M0 6H18V12H6V36H0V6Z" />
        </symbol>
        <symbol id="settings-about-letter-o" viewBox="0 0 24 42">
          <path class="settings-about-letter-shadow" d="M18 30H6V18H18V30Z" />
          <path d="M18 12H6V30H18V12ZM24 36H0V6H24V36Z" />
        </symbol>
        <symbol id="settings-about-letter-c" viewBox="0 0 24 42">
          <path class="settings-about-letter-shadow" d="M24 30H6V18H24V30Z" />
          <path d="M24 12H6V30H24V36H0V6H24V12Z" />
        </symbol>
        <symbol id="settings-about-letter-d" viewBox="0 0 24 42">
          <path class="settings-about-letter-shadow" d="M18 30H6V18H18V30Z" />
          <path d="M18 12H6V30H18V12ZM24 36H0V6H18V0H24V36Z" />
        </symbol>
        <symbol id="settings-about-letter-e" viewBox="0 0 24 42">
          <path class="settings-about-letter-shadow" d="M24 24V30H6V24H24Z" />
          <path d="M24 24H6V30H24V36H0V6H24V24ZM6 18H18V12H6V18Z" />
        </symbol>
      </defs>
      <For each={state.letters}>
        {(letter, index) => (
          <use href={`#settings-about-letter-${letter}`} x={X[index()]} width={WIDTH[letter]} height="42" />
        )}
      </For>
    </svg>
  )
}
