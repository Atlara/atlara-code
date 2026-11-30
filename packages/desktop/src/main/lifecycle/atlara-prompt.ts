// ATLARA: when the start prompt about a missing Atlara app is shown again (kept free of Electron for tests).

/** After "Continue without Atlara", the start prompt waits this long before asking again. */
export const ASK_AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** Whether to ask about a missing Atlara app now, given when the developer last chose to continue without it. */
export function shouldAskForAtlara(continuedAt: number | undefined, now: number): boolean {
  return continuedAt === undefined || !Number.isFinite(continuedAt) || now - continuedAt >= ASK_AGAIN_AFTER_MS
}
