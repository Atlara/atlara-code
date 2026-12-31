// ATLARA: the words of the local model's status line (`atlara-local-status.tsx`). Kept apart so it can be tested
// without a window. Input is the `atlara.local-progress` RPC's state (`@opencode/schema/atlara-local-progress`).

export type LocalProgress = {
  readonly active: boolean
  readonly phase?: "waiting" | "loading" | "reading" | "writing"
  readonly model?: string
  readonly read?: number
  readonly total?: number
  readonly cached?: number
  readonly fetched?: number
  readonly readPerSecond?: number
}

export type StatusLine = { readonly text: string; readonly hint?: string; readonly percent?: number }

/** A long first read: the standing prompt is read once per computer, then restored in moments. */
const FIRST_READ_HINT_TOKENS = 3_000

function modelName(model: string | undefined): string {
  if (!model) return "the model"
  return model.replace(/-q\d.*$/i, "").replace(/:latest$/i, "")
}

function count(n: number): string {
  return Math.round(n).toLocaleString("en-US")
}

export function remainingLabel(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined
  if (seconds < 45) return "less than a minute left"
  const minutes = Math.round(seconds / 60)
  return minutes <= 1 ? "about 1 min left" : `about ${minutes} min left`
}

/** The line to show, or undefined when nothing should be shown (no local request, or text is already arriving). */
export function localStatusLine(state: LocalProgress | undefined): StatusLine | undefined {
  if (!state?.active || !state.phase || state.phase === "writing") return undefined
  if (state.phase === "waiting")
    return { text: "Waiting: the model on this computer is busy with another task. Yours starts when it finishes." }
  if (state.phase === "loading" && state.fetched)
    return {
      text: `Getting this computer ready to run models: ${count(state.fetched / 1_000_000)} MB downloaded…`,
      hint: "This happens once.",
    }
  if (state.phase === "loading") return { text: `Loading ${modelName(state.model)} into memory…` }
  const total = state.total ?? 0
  if (total <= 0) return { text: "Reading your request…" }
  const read = Math.min(state.read ?? 0, total)
  const percent = Math.floor((read / total) * 100)
  const left =
    state.readPerSecond && state.readPerSecond > 0 ? remainingLabel((total - read) / state.readPerSecond) : undefined
  const text = `Reading your request: ${count(read)} of ${count(total)} (${percent}%)${left ? `, ${left}` : ""}`
  const hint =
    (state.cached ?? 0) === 0 && total >= FIRST_READ_HINT_TOKENS
      ? "The first request on this computer takes longest. Later ones start much faster."
      : undefined
  return { text, percent, ...(hint ? { hint } : {}) }
}
