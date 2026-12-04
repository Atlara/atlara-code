// ATLARA: the Atlara app opens Atlara Code with the linked computer's device credential (dev-ng-...) in
// ATLARA_API_KEY. It can do more than an API key (it acts as that computer), and whatever a process starts
// inherits its environment: shell commands, terminals, MCP servers, language servers. So every Atlara Code
// process takes the credential out of its environment as it starts, keeps it in memory, and hands it only to
// the Atlara Code processes that need it (the server it starts). Any other kind of key, such as a developer's
// own sk-ng- key, is left where it is.

export * as DeviceCredential from "./atlara-device-credential.js"

export const ENV_KEY = "ATLARA_API_KEY"
const PREFIX = "dev-ng-"

type Variables = Readonly<Record<string, string | undefined>>

const state: { credential?: string; bun?: boolean } = {}

export function isDeviceCredential(value: string | undefined) {
  return value?.trim().startsWith(PREFIX) === true
}

/** Moves a device credential from this process's environment into memory. Call before starting anything. */
export function take() {
  const value = process.env[ENV_KEY]?.trim()
  if (!value || !isDeviceCredential(value)) return
  state.credential = value
  delete process.env[ENV_KEY]
  coverBun()
}

/** The Atlara key this process may use itself: one in its environment comes first, else the one taken. */
export function key() {
  return process.env[ENV_KEY]?.trim() || state.credential
}

/** `process.env[name]`, for code that looks a provider's key up by variable name. */
export function read(name: string) {
  return name === ENV_KEY ? key() : process.env[name]
}

/** What to add to the environment of an Atlara Code server (or CLI that starts one) this process starts. */
export function forServer(): Record<string, string> {
  if (!state.credential || process.env[ENV_KEY]?.trim()) return {}
  return { [ENV_KEY]: state.credential }
}

/** A copy of `variables` without a device credential in ATLARA_API_KEY, however Windows would spell the name. */
export function without<T extends Variables>(variables: T) {
  return Object.fromEntries(
    Object.entries(variables).filter(([name, value]) => name.toUpperCase() !== ENV_KEY || !isDeviceCredential(value)),
  ) as T
}

/**
 * The environment for a program started by native code (the terminal library), which may lay `variables` over
 * the environment this process was started with. Once a credential was taken, leaving the name out is not
 * enough there, so it is set empty.
 */
export function forNative(variables: Record<string, string>): Record<string, string> {
  const clean = without(variables)
  if (!state.credential || Object.keys(clean).some((name) => name.toUpperCase() === ENV_KEY)) return clean
  return { ...clean, [ENV_KEY]: "" }
}

/** Forgets the credential taken. Only for tests, which share one process. */
export function reset() {
  state.credential = undefined
}

// Bun starts a program given no `env` with the environment Bun itself was started with, whatever has been
// deleted from process.env since. Plugins run in this process and can do that, so such calls get process.env.
function coverBun() {
  const bun = (globalThis as { Bun?: Record<"spawn" | "spawnSync", Spawn> }).Bun
  if (!bun || state.bun) return
  state.bun = true
  for (const method of ["spawn", "spawnSync"] as const) {
    const original = bun[method]
    // Called either as (command, options) or as ({ cmd, ...options }).
    bun[method] = (first, second) => {
      if (Array.isArray(first)) return original(first, withEnvironment(second))
      return original(withEnvironment(first as SpawnOptions))
    }
  }
}

type SpawnOptions = { env?: unknown }
type Spawn = (first: unknown, second?: SpawnOptions) => unknown

function withEnvironment(options: SpawnOptions | undefined) {
  return { ...options, env: options?.env ?? process.env }
}
