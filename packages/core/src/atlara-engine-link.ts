export * as AtlaraEngineLink from "./atlara-engine-link.js"

// ATLARA: the connection to the Atlara Engine, the separate program that runs models on this computer for every Atlara
// app. One per background service, however many projects are open.
//
// It fetches the engine when this computer does not have the build this version of Atlara Code names
// (`@opencode/util/atlara-engine-release`). That needs an Atlara account, so without one it waits for it. Then it starts
// the engine and holds one request open for as long as Atlara Code runs. The engine ends itself a while after its last app
// has gone. When that request ends, another app has replaced the engine with a newer one or it stopped, so it is started
// again. Apart from the download, everything here talks to 127.0.0.1 only: once the engine is here it works offline and
// without the account.

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { access, chmod, constants, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import type { AtlaraEngine } from "@opencode/schema/atlara-engine"
import {
  DATA_ENV,
  ENABLED_ENV,
  PROGRAM_ENV,
  releaseFor,
  type EngineRelease,
} from "@opencode/util/atlara-engine-release"
import { Path } from "@opencode/util/global"
import { AtlaraCodingLevels } from "./atlara-coding-levels.js"

const APP = "atlara-code"
/** What Atlara Code asks a model for: coding with tools, and reading screenshots. */
export const PURPOSE = "coding+images"

const REFRESH_MS = 30_000
const DOWNLOAD_REFRESH_MS = 1_500
/** The engine writes to the open request every 15 seconds; this long without one means it is gone. */
const SILENT_MS = 60_000
const RETRY_MS = 2_000
const MAX_RETRY_MS = 60_000
/** Fetching the engine has no limit in total, so a slow connection gets there; this long without a byte ends a try. */
const STALLED_MS = 60_000
/** How the engine marks a model download that ended because of the connection. It keeps what has arrived. */
const CONNECTION_LOST = "download_failed"

export type Connection = { readonly url: string; readonly key: string; readonly version: string }

export type EngineModel = {
  readonly name: string
  readonly tools: boolean
  readonly images: boolean
  readonly context?: number
}

export type Snapshot = {
  readonly phase: Exclude<AtlaraEngine.State["phase"], "off">
  readonly error?: string
  readonly connection?: Connection
  /** The installed models that can chat and use tools. */
  readonly models: ReadonlyArray<EngineModel>
  /** The one that suits coding here best. */
  readonly model?: string
  readonly offer?: { readonly model: string; readonly sizeGB: number }
  readonly choices?: ReadonlyArray<AtlaraEngine.Choice>
  readonly downloads: ReadonlyArray<AtlaraEngine.Download>
}

type Choice = { model?: string; size_gb?: number }
type Advice = { model?: string; download?: Choice; better?: Choice; faster?: Choice }
type ModelEntry = { name?: string; chat?: boolean; tools?: boolean; images?: boolean; context?: number }
type DownloadEntry = {
  model: string
  state: AtlaraEngine.Download["state"]
  done_bytes?: number
  total_bytes?: number
  error?: string
  code?: string
  next?: string
}
export type Machine = {
  loaded?: ReadonlyArray<{ name: string; context?: number; in_use?: number; waiting?: number }>
  loading?: ReadonlyArray<{ name: string; fetched_bytes?: number }>
  downloads?: ReadonlyArray<DownloadEntry>
}

export const enabled = () => process.env[ENABLED_ENV] === "1"

/** The address and key that `engine start` printed. Only an address on this computer is accepted. */
export function parseStart(output: string): Connection {
  const answer = JSON.parse(output) as { url?: unknown; key?: unknown; version?: unknown }
  if (typeof answer.url !== "string" || typeof answer.key !== "string") throw new Error("The engine did not start.")
  const url = new URL(answer.url)
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    throw new Error("The engine gave an address that is not on this computer.")
  return { url: url.origin, key: answer.key, version: String(answer.version ?? "") }
}

/** The window assumed for a model that has not run here yet. */
const SURE_WINDOW = 16_384

/**
 * `windows` holds the window each model had when it last ran here. Before a model has run, only its largest possible
 * window is known, which a computer short of memory may not reach. Believing it would let a conversation grow past what
 * the model reads, so such a model counts as `SURE_WINDOW` at most.
 */
export function toModels(entries: ReadonlyArray<ModelEntry>, windows: ReadonlyMap<string, number>): EngineModel[] {
  const window = (entry: ModelEntry) =>
    windows.get(entry.name ?? "") ?? Math.min(entry.context || SURE_WINDOW, SURE_WINDOW)
  return entries.flatMap((entry) =>
    entry.name && entry.chat !== false && entry.tools
      ? [
          {
            name: entry.name,
            tools: true,
            images: entry.images === true,
            context: window(entry),
          },
        ]
      : [],
  )
}

export function toDownloads(entries: ReadonlyArray<DownloadEntry>): AtlaraEngine.Download[] {
  return entries.map((entry) => ({
    model: entry.model,
    state: entry.state,
    done: entry.done_bytes ?? 0,
    total: entry.total_bytes ?? 0,
    ...(entry.code === CONNECTION_LOST
      ? { error: "The connection was lost. The download carries on by itself once it is back." }
      : entry.error
        ? { error: [entry.error, entry.next].filter(Boolean).join(" ") }
        : {}),
  }))
}

/**
 * The engine's advice without the models that code too badly to be shown. The next one it names takes the place of a
 * recommended one, and of an installed one the best other model that is here.
 */
export function goodEnough(
  advice: Advice,
  models: ReadonlyArray<EngineModel>,
  levels: { readonly enoughHere: (model: string) => boolean; readonly of: (model: string) => number | undefined },
): Advice {
  const good = (item: Choice | undefined) => (item?.model && levels.enoughHere(item.model) ? item : undefined)
  const other = () =>
    models
      .filter((item) => levels.enoughHere(item.name))
      .toSorted((a, b) => Number(b.images) - Number(a.images) || (levels.of(b.name) ?? 0) - (levels.of(a.name) ?? 0))[0]
      ?.name
  const model = good(advice)?.model ?? (advice.model ? other() : undefined)
  const better = good(advice.better)
  const faster = good(advice.faster)
  const download = good(advice.download) ?? (model ? undefined : (better ?? faster))
  return {
    ...(model ? { model } : {}),
    ...(download ? { download } : {}),
    ...(better && better !== download ? { better } : {}),
    ...(faster && faster !== download ? { faster } : {}),
  }
}

/**
 * The model to start with and the one to offer. A model that reads images is preferred; without one, any coding model
 * here answers rather than none.
 */
export function choose(
  withImages: Advice,
  coding: Advice,
  models: ReadonlyArray<EngineModel>,
  /** What the developer chose, which counts over what the engine recommends. */
  chosen?: { readonly model: string; readonly sizeGB: number },
) {
  const usable = (name: string | undefined) => (name && models.some((model) => model.name === name) ? name : undefined)
  const here = chosen && models.find((model) => plain(model.name) === plain(chosen.model))
  if (here) return { model: here.name }
  const wanted = withImages.download ?? (withImages.model ? undefined : coding.download)
  const model = usable(withImages.model) ?? usable(coding.model)
  return {
    ...(model ? { model } : {}),
    ...(chosen
      ? { offer: chosen }
      : wanted?.model && !usable(wanted.model)
        ? { offer: { model: wanted.model, sizeGB: wanted.size_gb ?? 0 } }
        : {}),
  }
}

/** The recommended model and what the developer can have instead: more capable but slower, or smaller and faster. */
export function choicesFor(
  withImages: Advice,
  coding: Advice,
  models: ReadonlyArray<EngineModel>,
  /** The choices at the last change of model. The engine stops naming a model once it is here. */
  kept: ReadonlyArray<AtlaraEngine.Choice> = [],
): AtlaraEngine.Choice[] {
  const here = (name: string) => models.some((model) => plain(model.name) === plain(name))
  if (kept.some((item) => here(item.model)))
    return kept.map((item) => (here(item.model) ? { ...item, sizeGB: 0 } : item))
  const from = withImages.download || withImages.model ? withImages : coding
  const list: ReadonlyArray<readonly [AtlaraEngine.Choice["kind"], Choice | undefined]> = [
    ["recommended", from.download ?? { model: from.model }],
    ["capable", from.better],
    ["faster", from.faster],
  ]
  const seen = new Set<string>()
  return list.flatMap(([kind, item]) => {
    if (!item?.model || seen.has(plain(item.model))) return []
    seen.add(plain(item.model))
    return [{ model: item.model, sizeGB: item.size_gb ?? 0, kind }]
  })
}

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

type Places = { readonly release: EngineRelease; readonly shared: string; readonly folder: string }

/** The file name the engine uses for itself on each system. */
export const programName = (platform: string = process.platform) => (platform === "win32" ? "engine.exe" : "engine")

/** Where every Atlara app's engine lives: the engine's own data folder (Go's `os.UserConfigDir`). */
export function sharedFolder(platform: string = process.platform, home = homedir(), appData = process.env.APPDATA) {
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "AtlaraEngine")
  return path.join(appData ?? "", "AtlaraEngine")
}

const ownProgram = (input: Places) => path.join(input.folder, input.release.version, programName())

/** The engine's program when it is on this computer: put there by another Atlara app, or fetched before. */
export async function installed(input: Places): Promise<string | undefined> {
  // A copy that may not be run is no use, and would be chosen again at every try.
  const genuine = (file: string) =>
    access(file, constants.X_OK)
      .then(() => readFile(file))
      .then(
        (data) => sha256(data) === input.release.sha256,
        () => false,
      )
  const shared = path.join(input.shared, "bin", input.release.version, programName())
  if (await genuine(shared)) return shared
  const own = ownProgram(input)
  if (await genuine(own)) return own
  return undefined
}

/** Atlara did not accept the account's key. */
export class NotSignedIn extends Error {}

type Source = Places & { readonly key: string; readonly fetcher?: typeof fetch; readonly stalledMs?: number }

const size = (file: string) =>
  stat(file).then(
    (found) => found.size,
    () => 0,
  )

/** Adds what is missing to `partial`. True once the server has sent all of it; false when the connection was lost. */
async function fetchRest(input: Source, partial: string): Promise<boolean> {
  const stalled = new AbortController()
  const limit = () => setTimeout(() => stalled.abort(), input.stalledMs ?? STALLED_MS)
  let timer = limit()
  const had = await size(partial)
  try {
    const response = await (input.fetcher ?? fetch)(input.release.url, {
      headers: { authorization: `Bearer ${input.key}`, ...(had ? { range: `bytes=${had}-` } : {}) },
      signal: stalled.signal,
    }).catch(() => undefined)
    if (!response) return false
    if (response.status === 401) throw new NotSignedIn("Atlara didn't accept this sign-in. Sign in again.")
    if (response.status === 416) return true // nothing is left to send; the fingerprint decides
    if (!response.ok)
      throw new Error(`Couldn't download what runs models on this computer (HTTP ${response.status}). Try again later.`)
    // Anything but a partial answer starts from the first byte again.
    const file = await open(partial, response.status === 206 ? "a" : "w")
    try {
      const reader = response.body!.getReader()
      while (true) {
        const next = await reader.read().catch(() => undefined)
        if (!next) return false
        if (next.done) return true
        clearTimeout(timer)
        timer = limit()
        await file.write(next.value)
      }
    } finally {
      await file.close()
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Downloads the engine's program with the key of an Atlara account. A lost connection is taken up again where it
 * stopped, at once while bytes keep arriving, and otherwise the next time this is called.
 */
export async function install(input: Source): Promise<string> {
  const { release } = input
  const own = ownProgram(input)
  const partial = path.join(input.folder, `${release.version}.partial`)
  await mkdir(input.folder, { recursive: true })
  while (true) {
    const had = await size(partial)
    if (await fetchRest(input, partial)) break
    if ((await size(partial)) <= had)
      throw new Error("Couldn't download what runs models on this computer. Check your connection.")
  }
  if (sha256(await readFile(partial)) !== release.sha256) {
    await rm(partial, { force: true })
    throw new Error("The download that runs models on this computer arrived damaged, so it was not used.")
  }
  await mkdir(path.dirname(own), { recursive: true })
  // A download is not executable on a Mac. Set before the rename, so the program never sits there unable to start.
  await chmod(partial, 0o755)
  await rename(partial, own)
  // The engine keeps its own copy, so earlier downloads are not needed any more.
  const old = (await readdir(input.folder)).filter((name) => name !== release.version)
  await Promise.all(
    old.map((name) => rm(path.join(input.folder, name), { recursive: true, force: true }).catch(() => {})),
  )
  return own
}

function launch(program: string, data: string | undefined): Promise<Connection> {
  return new Promise((resolve, reject) => {
    const args = ["start", "-app", APP, ...(data ? ["-data", data] : [])]
    execFile(program, args, { timeout: 60_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || "The part that runs models on this computer did not start."))
      try {
        resolve(parseStart(stdout))
      } catch (cause) {
        reject(cause)
      }
    })
  })
}

/** "Model" and "model:latest" are one model. */
const plain = (name: string) => name.toLowerCase().replace(/:latest$/, "")

/** What to do about the model the developer asked for, given what the engine says about its download. */
export function carryOn(
  wanted: string,
  downloads: ReadonlyArray<DownloadEntry>,
  models: ReadonlyArray<EngineModel>,
): "ask" | "wait" | "arrived" | "stop" {
  const entry = downloads.find((item) => plain(item.model) === plain(wanted))
  if (entry?.state === "downloading") return "wait"
  if (entry?.state === "done" || models.some((model) => plain(model.name) === plain(wanted))) return "arrived"
  // Not known to the engine: it was closed before the model had arrived.
  if (!entry || (entry.state === "failed" && entry.code === CONNECTION_LOST)) return "ask"
  // Cancelled, or it needs the developer: a full disk, say.
  return "stop"
}

/**
 * Whether the model for this computer is downloaded without being asked for: once, for a developer who signed in here
 * and has no model that answers. `before` is true once there was a model or a download, so one that was cancelled or
 * removed never comes back by itself.
 */
export function startsItself(input: {
  readonly signedIn: boolean
  readonly before: boolean
  /** A model the developer chose that is not here yet. */
  readonly wanted?: string
  readonly model?: string
  readonly offer?: { readonly model: string }
  readonly downloads: ReadonlyArray<unknown>
}): string | undefined {
  if (!input.signedIn || input.before || input.wanted || input.model || input.downloads.length > 0) return undefined
  return input.offer?.model
}

const beforeFile = () => path.join(Path.data, "atlara-engine-had-model.json")
const wantedFile = () => path.join(Path.data, "atlara-engine-wanted.json")
const chosenFile = () => path.join(Path.data, "atlara-engine-chosen.json")
const windowsFile = () => path.join(Path.data, "atlara-engine-windows.json")

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class Link {
  snapshot: Snapshot = { phase: "preparing", models: [], downloads: [] }
  private started = false
  private readonly listeners = new Set<() => void>()
  private wake: () => void = () => {}
  /** The window each model last ran with on this computer. */
  private readonly windows = new Map<string, number>()
  /** The Atlara account's key; null without an account, undefined until the plugin has said which. */
  private account: string | null | undefined
  private accountChanged: () => void = () => {}
  /** The model being downloaded for the developer, kept across restarts until it is here. */
  private wanted: string | undefined
  private gettingReady = false
  /** Signed in to Atlara in Atlara Code itself, not only in the Atlara app. */
  private signedIn = false
  private before = false
  private chosen: { readonly model: string; readonly sizeGB: number } | undefined
  private kept: ReadonlyArray<AtlaraEngine.Choice> | undefined

  /** Tells which account may download the engine. */
  useAccount(key: string | undefined, signedIn = false) {
    if (this.signedIn !== signedIn) {
      this.signedIn = signedIn
      this.wake()
    }
    if (this.account === (key ?? null)) return
    this.account = key ?? null
    this.accountChanged()
  }

  /** Starts the engine and keeps it; asking again changes nothing. */
  start() {
    if (this.started) return
    this.started = true
    void this.run()
  }

  /** What the list of models depends on; a change means providers have to be built again. */
  modelsKey() {
    return JSON.stringify([this.snapshot.connection, this.snapshot.models, this.snapshot.model])
  }

  /** Resolves once the models differ from `key`. */
  changed(key: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (!signal.aborted && this.modelsKey() === key) return
        this.listeners.delete(check)
        signal.removeEventListener("abort", check)
        resolve()
      }
      this.listeners.add(check)
      signal.addEventListener("abort", check)
      check()
    })
  }

  state(): AtlaraEngine.State {
    const now = this.snapshot
    const window = now.models.find((model) => model.name === now.model)?.context
    return {
      phase: now.phase,
      ...(now.error ? { error: now.error } : {}),
      ...(now.model ? { model: now.model } : {}),
      ...(window ? { window } : {}),
      ...(now.offer ? { offer: now.offer } : {}),
      ...(now.choices ? { choices: now.choices } : {}),
      downloads: now.downloads,
    }
  }

  async download(model: string) {
    await this.hadModel()
    await this.request("/v1/engine/models/download", { method: "POST", body: JSON.stringify({ model }) })
    await this.want(model)
    await this.refresh()
    this.wake()
  }

  /** Has this model answer from now on. Models that are already here stay, so going back needs no download. */
  async choose(model: string) {
    const choice = this.snapshot.choices?.find((item) => plain(item.model) === plain(model))
    if (!choice) throw new Error("That model is not offered for this computer.")
    if (this.wanted && plain(this.wanted) !== plain(model)) await this.cancel(this.wanted)
    this.chosen = { model: choice.model, sizeGB: choice.sizeGB }
    // Sizes as they were: a model that is here now may be removed later.
    this.kept = this.snapshot.choices?.map((item) => ({
      ...item,
      sizeGB: item.sizeGB || (this.kept?.find((old) => old.model === item.model)?.sizeGB ?? 0),
    }))
    await writeFile(chosenFile(), JSON.stringify({ chosen: this.chosen, choices: this.kept })).catch(() => {})
    if (this.snapshot.models.some((item) => plain(item.name) === plain(model))) return this.refresh()
    await this.download(choice.model)
  }

  async cancel(model: string) {
    await this.hadModel()
    if (this.wanted && plain(this.wanted) === plain(model)) await this.want(undefined)
    await this.request("/v1/engine/models/download", { method: "DELETE", body: JSON.stringify({ model }) })
    await this.refresh()
  }

  /** False when that could not be kept, so nothing may rely on it after a restart. */
  private async hadModel() {
    if (this.before) return true
    this.before = await writeFile(beforeFile(), "true").then(
      () => true,
      () => false,
    )
    return this.before
  }

  private async want(model: string | undefined) {
    if (this.wanted === model) return
    this.wanted = model
    await (model ? writeFile(wantedFile(), JSON.stringify({ model })) : rm(wantedFile(), { force: true })).catch(
      () => {},
    )
  }

  /** Takes up a download again that a lost connection or a restart ended. */
  private async resume(downloads: ReadonlyArray<DownloadEntry>) {
    const wanted = this.wanted
    if (!wanted) return
    const next = carryOn(wanted, downloads, this.snapshot.models)
    if (next === "wait") return
    if (next === "ask") {
      const started = await this.request<DownloadEntry>("/v1/engine/models/download", {
        method: "POST",
        body: JSON.stringify({ model: wanted }),
      })
      // Shown at once, and followed as closely as one the developer has just started.
      return this.set({
        downloads: toDownloads([...downloads.filter((item) => item.model !== started.model), started]),
      })
    }
    if (next === "arrived") return this.makeReady(wanted)
    await this.want(undefined)
  }

  /**
   * Has the engine load a model that has just arrived. That also fetches the program that runs it, so from then on it
   * works offline. Nothing waits for this: it takes as long as a slow connection needs.
   */
  private makeReady(model: string) {
    const connection = this.snapshot.connection
    if (!connection || this.gettingReady) return
    this.gettingReady = true
    void fetch(`${connection.url}/v1/engine/load`, {
      method: "POST",
      headers: { authorization: `Bearer ${connection.key}`, "content-type": "application/json" },
      body: JSON.stringify({ model }),
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => undefined)) as { error?: { code?: string } } | undefined
        // Without a connection it is tried again. Any other reason is told when the model is asked something.
        if (!response.ok && body?.error?.code === CONNECTION_LOST) return
        if (this.wanted === model) await this.want(undefined)
      })
      .catch(() => {}) // the engine went away; tried again when it is back
      .finally(() => (this.gettingReady = false))
  }

  async machine() {
    const machine = await this.request<Machine>("/v1/engine/machine")
    const learned = (machine.loaded ?? []).filter(
      (item) => item.context && this.windows.get(item.name) !== item.context,
    )
    if (learned.length === 0) return machine
    for (const item of learned) this.windows.set(item.name, item.context!)
    await writeFile(windowsFile(), JSON.stringify(Object.fromEntries(this.windows))).catch(() => {})
    this.set({
      models: this.snapshot.models.map((model) => ({
        ...model,
        context: this.windows.get(model.name) ?? model.context,
      })),
    })
    return machine
  }

  private set(next: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  private async request<T>(route: string, init: RequestInit = {}): Promise<T> {
    const connection = this.snapshot.connection
    if (!connection) throw new Error("Models on this computer are not ready yet. Try again in a moment.")
    const response = await fetch(connection.url + route, {
      ...init,
      headers: { authorization: `Bearer ${connection.key}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(30_000),
    })
    const body = (await response.json().catch(() => undefined)) as T & { error?: { message?: string } }
    if (!response.ok) throw new Error(body?.error?.message || `The engine answered HTTP ${response.status}.`)
    return body
  }

  private async refresh() {
    const advise = (words: string) =>
      this.request<Advice>(`/v1/engine/recommend?for=${encodeURIComponent(words)}`).catch(() => undefined)
    const [list, machine, withImages, coding] = await Promise.all([
      this.request<{ models?: ModelEntry[] }>("/v1/engine/models"),
      this.machine(),
      advise(PURPOSE),
      advise("coding"),
    ])
    const models = toModels(list.models ?? [], this.windows)
    this.set({
      models,
      // Without an answer, what was chosen before stays.
      ...(withImages && coding ? this.advised(withImages, coding, models) : {}),
      downloads: toDownloads(machine.downloads ?? []),
    })
    if (this.snapshot.model || this.wanted) await this.hadModel()
    const first = startsItself({
      ...this.snapshot,
      // Which model is good enough to download is known once the catalogue has answered.
      signedIn: this.signedIn && AtlaraCodingLevels.settled(),
      before: this.before,
      wanted: this.wanted,
    })
    if (first && (await this.hadModel())) await this.want(first)
    await this.resume(machine.downloads ?? []).catch(() => {}) // asked again at the next refresh
  }

  private advised(withImages: Advice, coding: Advice, models: ReadonlyArray<EngineModel>) {
    const images = goodEnough(withImages, models, AtlaraCodingLevels)
    const rest = goodEnough(coding, models, AtlaraCodingLevels)
    const kept = this.kept?.filter((item) => AtlaraCodingLevels.enoughHere(item.model))
    const chosen = this.chosen && AtlaraCodingLevels.enoughHere(this.chosen.model) ? this.chosen : undefined
    return {
      // Until a better model is here, the one that is keeps answering: taking it away would leave none offline.
      model: choose(withImages, coding, models).model,
      offer: undefined,
      ...choose(images, rest, models, chosen),
      choices: choicesFor(images, rest, models, kept),
    }
  }

  private async refreshDownloads() {
    const downloads = toDownloads((await this.machine()).downloads ?? [])
    const running = downloads.filter((item) => item.state === "downloading").length
    // One that ended may have brought a new model.
    if (running < this.snapshot.downloads.filter((item) => item.state === "downloading").length) return this.refresh()
    this.set({ downloads })
  }

  private async run() {
    AtlaraCodingLevels.onChange(() => this.wake())
    await AtlaraCodingLevels.load()
    const known = await readFile(windowsFile(), "utf8")
      .then(
        (text) => JSON.parse(text) as Record<string, number>,
        () => ({}),
      )
      .catch(() => ({}))
    for (const [name, window] of Object.entries(known)) if (window > 0) this.windows.set(name, window)
    const kept = await readFile(chosenFile(), "utf8")
      .then(
        (text) => JSON.parse(text) as { chosen?: { model: string; sizeGB: number }; choices?: AtlaraEngine.Choice[] },
      )
      .catch(() => undefined)
    this.chosen = kept?.chosen
    this.kept = kept?.choices
    this.before = await access(beforeFile()).then(
      () => true,
      () => false,
    )
    this.wanted = await readFile(wantedFile(), "utf8")
      .then((text) => (JSON.parse(text) as { model?: string }).model)
      .catch(() => undefined)
    let retry = RETRY_MS
    while (true) {
      try {
        const data = process.env[DATA_ENV] || undefined
        const release = releaseFor(process.platform, process.arch)
        const program = process.env[PROGRAM_ENV] || (release && (await this.obtain(this.places(release, data))))
        if (!program) throw new Error("This version of Atlara Code has no engine to run models with.")
        const connection = await launch(program, data)
        this.set({ connection })
        await this.request(`/v1/engine/apps/${APP}`, { method: "PUT", body: JSON.stringify({ purpose: PURPOSE }) })
        await this.refresh()
        this.set({ phase: "ready", error: undefined })
        retry = RETRY_MS
        await this.hold(connection)
      } catch (cause) {
        // Nothing answers at the old address, so its models are not offered until the engine is back.
        this.set({
          phase: "failed",
          error: cause instanceof Error ? cause.message : String(cause),
          connection: undefined,
          models: [],
          model: undefined,
          offer: undefined,
          choices: undefined,
          downloads: [],
        })
      }
      await wait(retry)
      retry = Math.min(MAX_RETRY_MS, retry * 2)
    }
  }

  /** The program that is here, or a download as soon as there is an account for it. */
  private async obtain(places: Places): Promise<string> {
    let refused: string | undefined
    while (true) {
      // Looked for each time: another Atlara app may put it here meanwhile.
      const here = await installed(places)
      if (here) return here
      const key = this.account
      if (key && key !== refused) {
        this.set({ phase: "preparing", error: undefined })
        try {
          return await install({ ...places, key })
        } catch (cause) {
          if (!(cause instanceof NotSignedIn)) throw cause
          refused = key
          this.set({ phase: "account", error: cause.message })
        }
      } else if (key === null) this.set({ phase: "account", error: undefined })
      // It may have changed while the lines above ran.
      if (this.account !== key) continue
      await Promise.race([wait(REFRESH_MS), new Promise<void>((resolve) => (this.accountChanged = resolve))])
    }
  }

  private places(release: EngineRelease, data: string | undefined): Places {
    const shared = data ?? sharedFolder()
    return { release, shared, folder: path.join(Path.data, "engine") }
  }

  /** Holds the request that keeps the engine running, and keeps what is known about it current, until it ends. */
  private async hold(connection: Connection) {
    const gone = new AbortController()
    let heard = Date.now()
    const listening = (async () => {
      const response = await fetch(`${connection.url}/v1/engine/connect`, {
        headers: { authorization: `Bearer ${connection.key}` },
        signal: gone.signal,
      })
      if (!response.ok || !response.body) return
      const reader = response.body.getReader()
      while (!(await reader.read()).done) heard = Date.now()
    })()
      .catch(() => {})
      .finally(() => gone.abort())
    while (!gone.signal.aborted) {
      const downloading = this.snapshot.downloads.some((item) => item.state === "downloading")
      const pause = downloading ? DOWNLOAD_REFRESH_MS : REFRESH_MS
      await Promise.race([wait(pause), listening, new Promise<void>((resolve) => (this.wake = resolve))])
      if (gone.signal.aborted) break
      if (Date.now() - heard > SILENT_MS) gone.abort()
      await (downloading ? this.refreshDownloads() : this.refresh()).catch(() => {}) // it may be busy; the next one tells
    }
  }
}

const current: { link?: Link } = {}

/** The background service's one connection, started on first use. */
export function shared(): Link {
  const link = (current.link ??= new Link())
  link.start()
  return link
}
