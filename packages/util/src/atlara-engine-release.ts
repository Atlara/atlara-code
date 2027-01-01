// ATLARA: which build of the Atlara Engine this version of Atlara Code uses, and whether it uses one at all.
//
// The engine runs models on this computer for every Atlara app. It is a separate program: Atlara Code downloads it,
// with the developer's Atlara account, and runs only the exact file whose fingerprint is written here. Systems without an
// entry in `RELEASES` use local models from the Atlara app.

export type EngineRelease = {
  readonly version: string
  /** Answers only with an Atlara account's key; a free account is enough. */
  readonly url: string
  /** SHA-256 of the program, in hex. */
  readonly sha256: string
}

// One entry per system, keyed `<platform>-<arch>` as Node names them. A system without an entry uses the Atlara app.
// Only ever a signed build, the same file Atlara Share uses: whichever app starts first runs the engine for both, and
// Share takes no work from the network with an engine whose publisher it cannot check.
export const RELEASES: Readonly<Record<string, EngineRelease | undefined>> = {
  "win32-x64": {
    version: "0.1.12",
    url: "https://api.atlara.ai/v1/engine/builds/engine-0.1.12-windows-amd64",
    sha256: "fbadd7cde9e80f879217ee766879ea4a6f2f968e477ab11da828bf4b43056ace",
  },
  "darwin-arm64": {
    version: "0.1.12",
    url: "https://api.atlara.ai/v1/engine/builds/engine-0.1.12-darwin-arm64",
    sha256: "9404f0d36dd1569ed00b70aeeae0b7b160ff1ca22db9d24eeab7b0f39f591819",
  },
}

/** The engine for this system. Windows on Arm runs the x64 build. */
export function releaseFor(
  platform: string,
  arch: string,
  releases: Readonly<Record<string, EngineRelease | undefined>> = RELEASES,
): EngineRelease | undefined {
  return releases[`${platform}-${arch}`] ?? (platform === "win32" ? releases["win32-x64"] : undefined)
}

/** Set for the background service when it should run models with the engine. */
export const ENABLED_ENV = "ATLARA_CODE_USE_ENGINE"
/** For development: a program to use instead of the published one, and a data folder apart from the shared one. */
export const PROGRAM_ENV = "ATLARA_CODE_ENGINE_PROGRAM"
export const DATA_ENV = "ATLARA_CODE_ENGINE_DATA"

export function usesEngine(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
  arch: string,
  releases: Readonly<Record<string, EngineRelease | undefined>> = RELEASES,
): boolean {
  if (platform !== "win32" && platform !== "darwin") return false
  return Boolean(env[PROGRAM_ENV]) || releaseFor(platform, arch, releases) !== undefined
}
