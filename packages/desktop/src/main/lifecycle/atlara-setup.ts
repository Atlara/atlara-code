// ATLARA: what main does for the two-step first launch (app/src/new-session/atlara-setup-dialog.tsx).

import { mkdirSync } from "node:fs"
import path from "node:path"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { execFile } from "node:child_process"
import os from "node:os"
import { app } from "electron"
import { Effect } from "effect"
import { engineRunsModels, modelFacts } from "./atlara-local"
import { isLowEnd } from "./atlara-low-end"
import { installedAtlara } from "./atlara-needed"
import { atlaraSetupDone } from "./atlara-setup-state"

const CLOUD_MODELS = "https://api.atlara.ai/v1/models"

// Only one window shows setup in a run.
const claim = { taken: false }

/** A dedicated NVIDIA card answers nvidia-smi; anything else counts as no dedicated card. */
const hasNvidiaCard = () =>
  new Promise<boolean>((resolve) => {
    if (process.platform === "darwin") return resolve(false)
    execFile("nvidia-smi", ["-L"], { timeout: 3_000, windowsHide: true }, (error, stdout) =>
      resolve(!error && stdout.includes("GPU")),
    )
  })

export const atlaraSetupInfo = Effect.gen(function* () {
  const show = !atlaraSetupDone() && !claim.taken
  const cloudKeyProvided = Boolean(DeviceCredential.key())
  const appInstalled = installedAtlara() !== undefined
  const none = { show, appInstalled, cloudKeyProvided, appRunning: false, pickedByAtlara: false, lowEnd: false }
  if (!show) return { ...none, model: null, window: null }
  claim.taken = true
  // With the engine, the first launch asks the background service about models (renderer/onboarding/atlara-setup.tsx).
  const facts = engineRunsModels()
    ? { answered: false, pickedByAtlara: false, model: undefined, window: undefined }
    : yield* modelFacts
  const discreteGpu = yield* Effect.promise(hasNvidiaCard)
  return {
    ...none,
    lowEnd: isLowEnd({ platform: process.platform, arch: process.arch, totalMemory: os.totalmem(), discreteGpu }),
    appRunning: facts.answered,
    pickedByAtlara: facts.pickedByAtlara,
    model: facts.model ?? null,
    window: facts.window ?? null,
  }
})

/** Whether Atlara Cloud accepts `key`, asked before it is saved so a mistyped key is caught here. */
export const checkAtlaraCloudKey = (key: string) =>
  Effect.tryPromise(async () => {
    const response = await fetch(CLOUD_MODELS, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (response.ok) return "ok" as const
    return response.status === 401 || response.status === 403 ? ("rejected" as const) : ("unreachable" as const)
  }).pipe(Effect.orElseSucceed(() => "unreachable" as const))

/** An empty folder to try Atlara Code in: under the home folder, which sync services leave alone. */
export const createAtlaraPracticeFolder = Effect.sync(() => {
  const directory = path.join(app.getPath("home"), "AtlaraCode", "practice")
  mkdirSync(directory, { recursive: true })
  return directory
})
