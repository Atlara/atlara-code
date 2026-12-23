// ATLARA: everything that makes this extension Atlara Code rather than OpenCode lives here:
//   - where the Atlara Code agent is on this computer (findCli),
//   - the settings it runs with: when the Atlara app is running, the coding model Atlara chose for this
//     machine, served by Atlara on 127.0.0.1:27734, with the same offline switches as the desktop app
//     (packages/desktop/src/main/lifecycle/atlara-local.ts) and the terminal launcher (atlara/run-local.ps1).
// Without the Atlara app the agent starts with whatever providers the user set up (Atlara Cloud, OpenRouter...).

import { existsSync } from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

export const ATLARA_API = "http://127.0.0.1:27734"
const OLLAMA_API = "http://127.0.0.1:11434"

export const DOWNLOAD_CODE = "https://github.com/Atlara/atlara-code/releases/latest"
export const DOWNLOAD_ATLARA = "https://atlara.ai/download"

const exe = (name: string) => (process.platform === "win32" ? `${name}.exe` : name)

/** The folders on PATH that hold an executable called `name`, first match wins. */
function onPath(name: string): string | undefined {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = path.join(dir, exe(name))
    if (existsSync(candidate)) {return candidate}
  }
  return undefined
}

/**
 * The agent bundled with the Atlara Code desktop app. Its Windows installer puts it under
 * %LOCALAPPDATA%\Programs\ai.atlara.code (the app ID, see packages/desktop/resources/windows/installer.nsh);
 * on a Mac it is inside Atlara Code.app.
 */
function bundledWithDesktopApp(): string | undefined {
  const candidates: string[] = []
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local")
    for (const folder of ["ai.atlara.code", "Atlara Code"]) {
      candidates.push(path.join(local, "Programs", folder, "resources", "opencode-cli.exe"))
    }
  } else if (process.platform === "darwin") {
    for (const root of ["/Applications", path.join(os.homedir(), "Applications")]) {
      candidates.push(path.join(root, "Atlara Code.app", "Contents", "Resources", "opencode-cli"))
    }
  } else {
    candidates.push("/opt/Atlara Code/resources/opencode-cli", "/usr/lib/atlara-code/resources/opencode-cli")
  }
  return candidates.find((candidate) => existsSync(candidate))
}

/**
 * The Atlara Code agent to run: the `atlaraCode.cliPath` setting, else `atlara-code` on PATH (a build from
 * source), else the one the desktop app installed. Never `opencode`: that would start upstream OpenCode.
 */
export function findCli(configured: string | undefined): string | undefined {
  const setting = configured?.trim()
  if (setting) {return setting}
  return onPath("atlara-code") ?? bundledWithDesktopApp()
}

/** The local profile shipped next to the agent (the desktop app's resources/atlara/), else the extension's copy. */
export function localProfile(cli: string, extensionPath: string): string | undefined {
  return [
    path.join(path.dirname(cli), "atlara", "opencode.local.json"),
    path.join(extensionPath, "atlara", "opencode.local.json"),
  ].find((candidate) => existsSync(candidate))
}

async function getJSON(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
    if (!response.ok) {return undefined}
    return (await response.json()) as unknown
  } catch {
    return undefined
  }
}

const comparable = (id: string) =>
  id
    .trim()
    .toLowerCase()
    .replace(/:latest$/u, "")

type Installed = { id: string; tools: boolean | undefined; size: number }

export type LocalChoice = {
  /** Undefined when Atlara is running but no installed model can use tools. */
  readonly model: string | undefined
  readonly chosenBy: "you" | "Atlara" | "fallback" | undefined
  readonly offered: readonly string[]
}

/**
 * Asks the Atlara app on this computer which model to code with. Undefined when the app is not running.
 * Same order as the desktop app: the user's setting, else the coding model Atlara chose (if still installed),
 * else the smallest installed model that can use tools.
 */
export async function chooseLocalModel(configured: string | undefined): Promise<LocalChoice | undefined> {
  const served = await getJSON(`${ATLARA_API}/v1/models`)
  if (served === undefined) {return undefined}

  const installed = new Map<string, Installed>()
  const tags = await getJSON(`${OLLAMA_API}/api/tags`)
  for (const model of ((tags as { models?: unknown } | undefined)?.models ?? []) as Array<{
    name?: unknown
    size?: unknown
    capabilities?: unknown
  }>) {
    if (typeof model.name !== "string") {continue}
    installed.set(comparable(model.name), {
      id: model.name,
      tools: Array.isArray(model.capabilities) ? model.capabilities.includes("tools") : undefined,
      size: typeof model.size === "number" ? model.size : 0,
    })
  }
  for (const model of ((served as { data?: unknown }).data ?? []) as Array<{ id?: unknown }>) {
    if (typeof model.id !== "string" || installed.has(comparable(model.id))) {continue}
    installed.set(comparable(model.id), { id: model.id, tools: undefined, size: 0 })
  }
  const all = [...installed.values()]
  // Atlara answered /v1/models, so the list is known: an empty one means nothing is installed.
  const isInstalled = (id: string) => installed.has(comparable(id))

  let model: string | undefined
  let chosenBy: LocalChoice["chosenBy"]
  const mine = configured?.trim()
  if (mine) {
    model = mine
    chosenBy = "you"
  } else {
    const roles = await getJSON(`${ATLARA_API}/api/model-roles`)
    const coding = (roles as { coding?: unknown } | undefined)?.coding
    if (typeof coding === "string" && coding && isInstalled(coding)) {
      model = coding
      chosenBy = "Atlara"
    } else {
      model = all.filter((entry) => entry.tools === true).sort((a, b) => a.size - b.size)[0]?.id
      chosenBy = model ? "fallback" : undefined
    }
  }
  const usable = all.filter((entry) => entry.tools !== false).map((entry) => entry.id)
  const offered = model ? [model, ...usable.filter((id) => comparable(id) !== comparable(model))] : usable
  return { model, chosenBy, offered }
}

/** The environment that points the agent at Atlara on this computer, fully offline. */
export function localEnvironment(choice: LocalChoice, profile: string | undefined): Record<string, string> {
  const models = Object.fromEntries(choice.offered.map((id) => [id, { name: id, tool_call: true }]))
  return {
    ...(profile ? { OPENCODE_CONFIG: profile } : {}),
    OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_FREE_MODELS: "1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      provider: {
        atlara: {
          // Repeated from the profile so the provider exists even when no profile file was found.
          npm: "@ai-sdk/openai-compatible",
          name: "Atlara (this computer)",
          options: { baseURL: `${ATLARA_API}/v1` },
          models,
        },
      },
      ...(choice.model ? { model: `atlara/${choice.model}` } : {}),
    }),
  }
}
