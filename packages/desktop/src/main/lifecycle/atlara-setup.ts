// ATLARA: what main does for the two-step first launch (app/src/new-session/atlara-setup-dialog.tsx).

import { mkdirSync } from "node:fs"
import path from "node:path"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { app } from "electron"
import { Effect } from "effect"
import { chooseModel, installedModels } from "./atlara-local"
import { installedAtlara } from "./atlara-needed"
import { atlaraSetupDone } from "./atlara-setup-state"

const ATLARA_API = "http://127.0.0.1:27734"
const CLOUD_MODELS = "https://api.atlara.ai/v1/models"

// Only one window shows setup in a run.
const claim = { taken: false }

const comparable = (id: string) =>
  id
    .trim()
    .toLowerCase()
    .replace(/:latest$/u, "")

const agentModels = Effect.tryPromise(async () => {
  const response = await fetch(`${ATLARA_API}/v1/models`, { signal: AbortSignal.timeout(2_000) })
  if (!response.ok) return undefined
  return (await response.json()) as { data?: ReadonlyArray<{ id?: string; context_window?: number }> }
}).pipe(Effect.orElseSucceed(() => undefined))

export const atlaraSetupInfo = Effect.gen(function* () {
  const show = !atlaraSetupDone() && !claim.taken
  const cloudKeyProvided = Boolean(DeviceCredential.key())
  const appInstalled = installedAtlara() !== undefined
  if (!show) return { show, appInstalled, appRunning: false, cloudKeyProvided, model: null, window: null }
  claim.taken = true
  const served = yield* agentModels
  const choice = yield* chooseModel(yield* installedModels)
  const window = served?.data?.find(
    (model) => choice && typeof model.id === "string" && comparable(model.id) === comparable(choice.model),
  )?.context_window
  return {
    show,
    appInstalled,
    appRunning: served !== undefined,
    cloudKeyProvided,
    model: choice?.model ?? null,
    window: window ?? null,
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
