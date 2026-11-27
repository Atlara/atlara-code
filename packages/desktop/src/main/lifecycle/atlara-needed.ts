// ATLARA: Atlara Code runs models on this computer through the Atlara app (it chooses, sizes and tunes
// the model for the device). At start, before the background service and the model choice, make sure
// Atlara is answering; if not, say so plainly and offer the next step:
//   - installed but not running: Open Atlara (start it and wait until it answers), or continue;
//   - not installed: Download Atlara (atlara.ai/download), or continue.
// Continuing is always possible: other model providers can be connected without Atlara.

import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { dialog, shell } from "electron"
import { Effect } from "effect"

const ATLARA_HEALTH = "http://127.0.0.1:27734/health"
const DOWNLOAD_URL = "https://atlara.ai/download"
/** How long to wait for Atlara after starting it: its first start also starts the local runtime. */
const START_WAIT_MS = 60_000

const answering = (timeoutMs = 1_500) =>
  Effect.tryPromise(async () => (await fetch(ATLARA_HEALTH, { signal: AbortSignal.timeout(timeoutMs) })).ok).pipe(
    Effect.orElseSucceed(() => false),
  )

/** The installed Atlara app, if any. */
export function installedAtlara(): string | undefined {
  const candidates =
    process.platform === "win32"
      ? [path.join(process.env.LOCALAPPDATA ?? "", "Atlara", "atlara.exe")]
      : process.platform === "darwin"
        ? ["/Applications/Atlara.app", path.join(process.env.HOME ?? "", "Applications", "Atlara.app")]
        : []
  return candidates.find((candidate) => candidate && existsSync(candidate))
}

const startAtlara = (app: string) =>
  Effect.sync(() => {
    const child =
      process.platform === "darwin"
        ? spawn("open", ["-a", app], { detached: true, stdio: "ignore" })
        : spawn(app, [], { detached: true, stdio: "ignore" })
    child.on("error", () => undefined)
    child.unref()
  })

const waitForAtlara = Effect.gen(function* () {
  const deadline = Date.now() + START_WAIT_MS
  while (Date.now() < deadline) {
    if (yield* answering()) return true
    yield* Effect.sleep("1 second")
  }
  return false
})

/** Makes sure Atlara is running, asking the developer what to do when it is not. Never blocks start for good. */
export const ensureAtlaraRunning = Effect.gen(function* () {
  if (yield* answering()) return
  const app = installedAtlara()
  const choice = yield* Effect.promise(() =>
    dialog.showMessageBox({
      type: "info",
      title: "Atlara Code",
      message: app ? "Atlara is not running" : "Atlara Code works with the Atlara app",
      detail: app
        ? "Atlara Code runs AI models on this computer through the Atlara app, which picks and tunes the model for your device. Open Atlara to use them."
        : "Atlara Code runs AI models on this computer through the free Atlara app, which picks and tunes the model for your device. Install Atlara to use them. You can also connect another model provider instead.",
      buttons: [app ? "Open Atlara" : "Download Atlara", "Continue without Atlara"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }),
  )
  if (choice.response !== 0) return
  if (!app) {
    yield* Effect.promise(() => shell.openExternal(DOWNLOAD_URL)).pipe(Effect.catch(() => Effect.void))
    return
  }
  yield* startAtlara(app)
  if (yield* waitForAtlara) return
  yield* Effect.logWarning("Atlara did not answer after starting it; continuing without it")
})

/** Atlara is running but has no model installed: say so, and offer to open Atlara to download one. */
export const explainNoModel = Effect.gen(function* () {
  const app = installedAtlara()
  const choice = yield* Effect.promise(() =>
    dialog.showMessageBox({
      type: "info",
      title: "Atlara Code",
      message: "No model is installed in Atlara",
      detail:
        "Atlara Code needs a model on this computer. Open Atlara, go to Models and download one (Atlara recommends one for your computer), then restart Atlara Code. You can also connect another model provider instead.",
      buttons: app ? ["Open Atlara", "Continue"] : ["Continue"],
      defaultId: 0,
      cancelId: app ? 1 : 0,
      noLink: true,
    }),
  )
  if (app && choice.response === 0) yield* startAtlara(app)
})
