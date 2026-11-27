// ATLARA: run the agent the desktop app starts against Atlara on this computer, fully offline,
// exactly as atlara/run-local.ps1 does for the terminal app:
//   - the local profile (atlara/opencode.local.json, bundled as resources/atlara/),
//   - the offline switches (no model list from models.opencode.ai, no update checks, no
//     OpenCode-hosted free models, no skills picked up from ~/.claude),
//   - the model the Atlara app chose for coding on this machine (GET /api/model-roles on the local
//     agent), passed with Atlara's address in OPENCODE_CONFIG_CONTENT.
// Set before the background service starts; the service keeps them until it restarts.

import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { app } from "electron"
import { Effect } from "effect"
import { ensureAtlaraRunning } from "./atlara-needed"

const ATLARA_API = "http://127.0.0.1:27734"
const OLLAMA_API = "http://127.0.0.1:11434"

/** Where the bundled local profile is: packaged under resources/atlara/, in development the repo's atlara/. */
export function localProfilePath(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "atlara", "opencode.local.json")]
    : [path.resolve(app.getAppPath(), "..", "..", "atlara", "opencode.local.json")]
  return candidates.find((candidate) => existsSync(candidate))
}

const getJSON = (url: string) =>
  Effect.tryPromise(async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
    if (!response.ok) throw new Error(`${url} answered ${response.status}`)
    return (await response.json()) as unknown
  })

/** The coding model Atlara chose, else (an Atlara that does not publish one) the smallest installed model that can use tools. */
export const chooseModel = Effect.gen(function* () {
  const fromEnv = process.env.ATLARA_CODE_MODEL?.trim()
  if (fromEnv) return { model: fromEnv, chosenBy: "you" as const }
  const quiet = (what: string) => (error: unknown) =>
    Effect.logWarning(`Atlara model choice: ${what} unavailable`, { error: String(error) }).pipe(Effect.as(undefined))
  const roles = yield* getJSON(`${ATLARA_API}/api/model-roles`).pipe(Effect.catch(quiet("model roles")))
  const coding = (roles as { coding?: unknown } | undefined)?.coding
  if (typeof coding === "string" && coding) return { model: coding, chosenBy: "Atlara" as const }
  const tags = yield* getJSON(`${OLLAMA_API}/api/tags`).pipe(Effect.catch(quiet("installed models")))
  const models = ((tags as { models?: unknown } | undefined)?.models ?? []) as Array<{
    name?: string
    size?: number
    capabilities?: string[]
  }>
  const smallest = models
    .filter((model) => typeof model.name === "string" && (model.capabilities ?? []).includes("tools"))
    .sort((a, b) => (a.size ?? 0) - (b.size ?? 0))[0]
  return smallest?.name ? { model: smallest.name, chosenBy: "fallback" as const } : undefined
})

export const applyAtlaraLocalEnvironment = Effect.gen(function* () {
  const profile = localProfilePath()
  if (!profile) {
    yield* Effect.logWarning("Atlara local profile not found; starting with OpenCode defaults")
    return
  }
  // Atlara first: the model choice below asks it which model to use.
  yield* ensureAtlaraRunning
  const choice = yield* chooseModel
  const baseURL = `${ATLARA_API}/v1`
  Object.assign(process.env, {
    OPENCODE_CONFIG: profile,
    OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_FREE_MODELS: "1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify(
      choice
        ? {
            provider: {
              atlara: {
                options: { baseURL },
                models: { [choice.model]: { name: choice.model, tool_call: true } },
              },
            },
            model: `atlara/${choice.model}`,
          }
        : { provider: { atlara: { options: { baseURL } } } },
    ),
  })
  yield* Effect.logInfo("Atlara local environment", { profile, model: choice?.model, chosenBy: choice?.chosenBy })
})

/**
 * The background service's registration file. The bundled CLI is built on the "atlara" channel, so it
 * registers as service-atlara.json (and keeps its sessions in opencode-atlara.db), apart from an OpenCode
 * install's service.json; the client library's default would never find it.
 */
export function atlaraServiceFile(home = app.getPath("home")): string {
  return path.join(process.env.XDG_STATE_HOME ?? path.join(home, ".local", "state"), "opencode", "service-atlara.json")
}

const SETTINGS_KEYS = [
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
  "OPENCODE_DISABLE_MODELS_FETCH",
  "OPENCODE_DISABLE_AUTOUPDATE",
  "OPENCODE_DISABLE_FREE_MODELS",
] as const

/**
 * A fingerprint of what the background service is started with: the local profile's contents, the
 * offline switches and Atlara's model. The service outlives the app and is adopted on the next launch,
 * so without this a changed profile or a newly chosen model never reached it.
 */
export function atlaraServiceSettings(cliVersion: string): string {
  const hash = createHash("sha256")
  hash.update(cliVersion)
  for (const key of SETTINGS_KEYS) hash.update(`\0${key}=${process.env[key] ?? ""}`)
  const profile = process.env.OPENCODE_CONFIG
  if (profile && existsSync(profile)) hash.update(readFileSync(profile))
  return hash.digest("hex")
}

/** Where the fingerprint of the running service's settings is kept between launches. */
export function atlaraServiceSettingsFile(): string {
  return path.join(app.getPath("userData"), "atlara-service-settings")
}
