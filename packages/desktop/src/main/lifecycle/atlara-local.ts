// ATLARA: run the agent the desktop app starts against Atlara on this computer, fully offline,
// exactly as atlara/run-local.ps1 does for the terminal app:
//   - the local profile (atlara/opencode.local.json, bundled as resources/atlara/),
//   - the offline switches (no model list from models.opencode.ai, no update checks, no
//     OpenCode-hosted free models, no skills picked up from ~/.claude),
//   - the model the Atlara app chose for coding on this machine (GET /api/model-roles on the local
//     agent), passed with Atlara's address in OPENCODE_CONFIG_CONTENT.
// On Windows and Mac the Atlara Engine takes the app's place once a build of it is published (atlara-engine-release.ts): the
// background service starts the engine and gets the models and its address from it (core/src/plugin/atlara-engine.ts), so
// nothing is asked or started here.
// Set before the background service starts; the service keeps them until it restarts.

import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { DATA_ENV, ENABLED_ENV, PROGRAM_ENV, usesEngine } from "@opencode/util/atlara-engine-release"
import { app } from "electron"
import { Effect } from "effect"
import { ensureAtlaraRunning, explainNoModel } from "./atlara-needed"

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

type InstalledModel = {
  readonly id: string
  readonly tools: boolean | undefined
  readonly size: number
  readonly window?: number
}

const comparable = (id: string) =>
  id
    .trim()
    .toLowerCase()
    .replace(/:latest$/u, "")

/**
 * The models installed in Atlara right now: what its runtimes serve (GET /v1/models) and the files its
 * Ollama holds (with tool support and size). Undefined when Atlara does not answer, so callers can tell
 * "nothing installed" from "could not ask". `answered` says whether Atlara itself replied.
 */
const askRuntimes = Effect.gen(function* () {
  const quiet = (what: string) => (error: unknown) =>
    Effect.logWarning(`Atlara model list: ${what} unavailable`, { error: String(error) }).pipe(Effect.as(undefined))
  const [served, tags] = yield* Effect.all(
    [
      getJSON(`${ATLARA_API}/v1/models`).pipe(Effect.catch(quiet("served models"))),
      getJSON(`${OLLAMA_API}/api/tags`).pipe(Effect.catch(quiet("installed models"))),
    ],
    { concurrency: 2 },
  )
  const answered = served !== undefined
  // An Ollama running on its own is a provider of its own; its models are not Atlara's to list or choose from.
  if (served === undefined) return { answered, installed: undefined }
  const byId = new Map<string, InstalledModel>()
  for (const model of ((tags as { models?: unknown } | undefined)?.models ?? []) as Array<{
    name?: string
    size?: number
    capabilities?: string[]
  }>) {
    if (typeof model.name !== "string") continue
    byId.set(comparable(model.name), {
      id: model.name,
      tools: Array.isArray(model.capabilities) ? model.capabilities.includes("tools") : undefined,
      size: model.size ?? 0,
    })
  }
  for (const model of ((served as { data?: unknown } | undefined)?.data ?? []) as Array<{
    id?: string
    context_window?: number
  }>) {
    if (typeof model.id !== "string") continue
    const known = byId.get(comparable(model.id)) ?? { id: model.id, tools: undefined, size: 0 }
    byId.set(comparable(model.id), { ...known, window: model.context_window })
  }
  const installed: ReadonlyArray<InstalledModel> | undefined = [...byId.values()]
  return { answered, installed }
})

/** The installed models alone. */
export const installedModels = askRuntimes.pipe(Effect.map((asked) => asked.installed))

/**
 * The model to start with: yours (ATLARA_CODE_MODEL), else the coding model Atlara chose, else the smallest
 * installed model that can use tools. A choice that is not installed any more is skipped (a model deleted in
 * Atlara stayed offered until this check).
 */
export const chooseModel = (installed: ReadonlyArray<InstalledModel> | undefined) =>
  Effect.gen(function* () {
    const fromEnv = process.env.ATLARA_CODE_MODEL?.trim()
    if (fromEnv) return { model: fromEnv, chosenBy: "you" as const }
    const isInstalled = (id: string) =>
      installed === undefined || installed.some((model) => comparable(model.id) === comparable(id))
    const roles = yield* getJSON(`${ATLARA_API}/api/model-roles`).pipe(Effect.orElseSucceed(() => undefined))
    const coding = (roles as { coding?: unknown } | undefined)?.coding
    if (typeof coding === "string" && coding && isInstalled(coding))
      return { model: coding, chosenBy: "Atlara" as const }
    const smallest = (installed ?? []).filter((model) => model.tools === true).sort((a, b) => a.size - b.size)[0]
    return smallest ? { model: smallest.id, chosenBy: "fallback" as const } : undefined
  })

/** The models offered in the model picker: every installed model that can (or may) use tools, the choice first. */
export function offeredModels(installed: ReadonlyArray<InstalledModel> | undefined, choice: string | undefined) {
  const ids = (installed ?? []).filter((model) => model.tools !== false).map((model) => model.id)
  const all = choice ? [choice, ...ids.filter((id) => comparable(id) !== comparable(choice))] : ids
  return Object.fromEntries(all.map((id) => [id, { name: id, tool_call: true }]))
}

/** What the first launch says about the model on this computer. */
export type ModelFacts = {
  readonly answered: boolean
  readonly model: string | undefined
  readonly pickedByAtlara: boolean
  readonly window: number | undefined
}

const factsOf = (
  asked: { answered: boolean; installed: ReadonlyArray<InstalledModel> | undefined },
  choice: { model: string; chosenBy: string } | undefined,
): ModelFacts => ({
  answered: asked.answered,
  model: choice?.model,
  pickedByAtlara: choice?.chosenBy === "Atlara",
  window: asked.installed?.find((model) => choice && comparable(model.id) === comparable(choice.model))?.window,
})

// What startup found, while the window was still on its splash.
const atStart: { facts?: ModelFacts } = {}

/** What startup learned about the local model; asked again only when it found none then. */
export const modelFacts = Effect.gen(function* () {
  if (atStart.facts?.model) return atStart.facts
  const asked = yield* askRuntimes
  return factsOf(asked, yield* chooseModel(asked.installed))
})

/** Whether models on this computer are run by the Atlara Engine instead of the Atlara app. */
export const engineRunsModels = () => usesEngine(process.env, process.platform, process.arch)

const OFFLINE_SWITCHES = {
  OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_FREE_MODELS: "1",
}

export const applyAtlaraLocalEnvironment = Effect.gen(function* () {
  const profile = localProfilePath()
  if (!profile) {
    yield* Effect.logWarning("Atlara local profile not found; starting with OpenCode defaults")
    return
  }
  if (engineRunsModels()) {
    delete process.env.OPENCODE_CONFIG_CONTENT
    Object.assign(process.env, { OPENCODE_CONFIG: profile, ...OFFLINE_SWITCHES, [ENABLED_ENV]: "1" })
    yield* Effect.logInfo("Atlara local environment", { profile, engine: true })
    return
  }
  delete process.env[ENABLED_ENV]
  // Atlara first: the model choice below asks it which model to use.
  yield* ensureAtlaraRunning
  const asked = yield* askRuntimes
  const installed = asked.installed
  if (installed !== undefined && installed.length === 0) yield* explainNoModel
  const choice = yield* chooseModel(installed)
  atStart.facts = factsOf(asked, choice)
  const baseURL = `${ATLARA_API}/v1`
  const models = offeredModels(installed, choice?.model)
  Object.assign(process.env, {
    OPENCODE_CONFIG: profile,
    ...OFFLINE_SWITCHES,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      provider: { atlara: { options: { baseURL }, models } },
      // Atlara's own Ollama answers at the usual address, so its models would be listed twice.
      ...(asked.answered ? { disabled_providers: ["ollama"] } : {}),
      ...(choice ? { model: `atlara/${choice.model}` } : {}),
    }),
  })
  yield* Effect.logInfo("Atlara local environment", {
    profile,
    model: choice?.model,
    chosenBy: choice?.chosenBy,
    offered: Object.keys(models),
  })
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
  ENABLED_ENV,
  PROGRAM_ENV,
  DATA_ENV,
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
