// ATLARA: Atlara Code runs models on this computer through the Atlara app (it chooses, sizes and tunes
// the model for the device). At start, before the background service and the model choice, make sure
// Atlara is answering; if not, say so plainly and offer the next step:
//   - installed but not running: Open Atlara (start it and wait until it answers), or continue;
//   - not installed: Download Atlara (the installer), Use Atlara Cloud (cloud.atlara.ai, for an API key),
//     or not now. After "Not now" it is not asked again for a week (the new-session screen keeps a quiet tip).
// Continuing is always possible: other model providers can be connected without Atlara.

import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { app as electronApp, dialog, shell } from "electron"
import { shouldAskForAtlara } from "./atlara-prompt"
import { atlaraSetupDone } from "./atlara-setup-state"
import { Effect } from "effect"

const ATLARA_HEALTH = "http://127.0.0.1:27734/health"
// The installer itself, so one click downloads it (same addresses as app/src/new-session/atlara-tip.ts).
const DOWNLOAD_URL =
  process.platform === "win32"
    ? "https://cloud.atlara.ai/downloads/Atlara_latest_x64-setup.exe"
    : process.platform === "darwin" && process.arch === "arm64"
      ? "https://cloud.atlara.ai/downloads/Atlara_latest_aarch64.pkg"
      : "https://atlara.ai/download"
const CLOUD_URL = "https://cloud.atlara.ai"

const promptStatePath = () => path.join(electronApp.getPath("userData"), "atlara-prompt.json")

const readContinuedAt = (): number | undefined => {
  try {
    const value = (JSON.parse(readFileSync(promptStatePath(), "utf8")) as { continuedAt?: unknown }).continuedAt
    return typeof value === "number" ? value : undefined
  } catch {
    return undefined
  }
}

const writeContinuedAt = (value: number) => {
  try {
    mkdirSync(path.dirname(promptStatePath()), { recursive: true })
    writeFileSync(promptStatePath(), JSON.stringify({ continuedAt: value }))
  } catch {}
}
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
  // Until the two-step first launch is done, it makes this offer itself, after the terms
  // (atlara-setup-dialog.tsx): asking here would put a system box in front of the first screen.
  // After that: installed but stopped, always offer to open it. Not installed: at most once a week after "continue".
  if (!atlaraSetupDone()) return
  if (!app && !shouldAskForAtlara(readContinuedAt(), Date.now())) return
  const choice = yield* Effect.promise(() =>
    dialog.showMessageBox({
      type: "info",
      title: "Atlara Code",
      message: app ? "Open Atlara to use models on your computer" : "Choose where your AI runs",
      detail: app
        ? "Local models have no charge per request, work offline, and don't send your code to a cloud model."
        : [
            "On your computer, with the free Atlara app",
            "• No charge per request, and it works offline",
            "• Your code and prompts aren't sent to a cloud model",
            "• Atlara picks and tunes a coding model for your machine",
            "",
            "In the cloud, with your Atlara account",
            "• Larger models for harder tasks, or if your computer is modest",
            '• "Auto" picks a model for each request',
            "• Pay for what you use",
            "",
            "You can use both, or connect another provider.",
            "After choosing Cloud, add your key under Settings, Providers, Atlara.",
          ].join("\n"),
      buttons: app
        ? ["Open Atlara", "Continue without local models"]
        : ["Download Atlara", "Use cloud models", "Not now"],
      defaultId: 0,
      cancelId: app ? 1 : 2,
      noLink: true,
    }),
  )
  if (!app && choice.response === 1) {
    // A path was chosen: like "Not now", not asked again for a week (the new-session tip still offers both).
    writeContinuedAt(Date.now())
    yield* Effect.promise(() => shell.openExternal(CLOUD_URL)).pipe(Effect.catch(() => Effect.void))
    return
  }
  if (choice.response !== 0) {
    if (!app) writeContinuedAt(Date.now())
    return
  }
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
