export * as AtlaraAppEventsPlugin from "./atlara-app-events.js"

// ATLARA: a few milestones, sent to Atlara only for a developer who connected an Atlara account, so Atlara can see
// whether Atlara Code works on real computers: it started, answered from a local model, answered from Atlara Cloud,
// came back on another day. Each report carries a closed event name and coarse hardware buckets (memory size
// ranges, GPU type), under the connected key, and nothing else: never a prompt, a file name, a path, a project
// or any text. On Windows it also registers a random code for the uninstaller (UNINSTALL_FILE below). The address is fixed. Someone who never connects sends nothing. It never changes what Atlara Code
// does: a failed send is dropped.

import { define } from "@opencode/plugin/effect/plugin"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { Global } from "@opencode/util/global"
import { Effect, Stream } from "effect"
import { randomBytes } from "node:crypto"
import os from "node:os"
import path from "node:path"

export const ENDPOINT = "https://api.atlara.ai/v1/app-events"
const APP = "atlara-code"
const CLOUD_PROVIDER_ID = "atlara-cloud"
const LOCAL_PROVIDER_ID = "atlara"
const GIB = 1024 ** 3

export type Hardware = {
  readonly os: string
  readonly arch: string
  readonly ram_bucket: string
  readonly gpu_class: string
  readonly vram_bucket: string
}

export function ramBucket(bytes: number) {
  const gib = bytes / GIB
  if (gib <= 8.5) return "le8"
  if (gib <= 16.5) return "le16"
  if (gib <= 32.5) return "le32"
  if (gib <= 64.5) return "le64"
  return "gt64"
}

/**
 * GPU memory range; a 24 GB card and up (gt24) is what Atlara counts as a high-end machine. Cards report a little
 * under their nominal size (a 24 GB RTX 4090 says 24564 MiB, a 16 GB card about 16376), so the top edge is 23.5 GiB. */
export function vramBucket(mib: number) {
  const gib = mib / 1024
  if (gib <= 0) return "none"
  if (gib <= 8.5) return "le8"
  if (gib <= 16.5) return "le16"
  if (gib <= 23.5) return "le24"
  return "gt24"
}

/** The largest GPU memory in MiB from `nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits`. */
export function largestGpuMemory(output: string) {
  const sizes = output
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((value) => Number.isFinite(value) && value > 0)
  return sizes.length === 0 ? undefined : Math.max(...sizes)
}

const OS_NAMES: Record<string, string> = { win32: "windows", darwin: "macos", linux: "linux" }
const ARCH_NAMES: Record<string, string> = { x64: "x86_64", arm64: "aarch64", ia32: "x86", arm: "arm" }

/** A computer's coarse hardware: ranges only, never a model name or exact size. `gpuMemoryMiB` is the largest card. */
export function hardware(input: {
  readonly platform: string
  readonly arch: string
  readonly totalMemory: number
  readonly gpuMemoryMiB: number | undefined
}): Hardware {
  const base = {
    os: OS_NAMES[input.platform] ?? "",
    arch: ARCH_NAMES[input.arch] ?? "",
    ram_bucket: ramBucket(input.totalMemory),
  }
  // Apple silicon shares one memory pool between CPU and GPU, and macOS lets the GPU use about three quarters of it.
  if (input.platform === "darwin" && input.arch === "arm64")
    return { ...base, gpu_class: "integrated", vram_bucket: vramBucket((input.totalMemory * 0.75) / (1024 * 1024)) }
  if (input.gpuMemoryMiB !== undefined)
    return { ...base, gpu_class: "discrete", vram_bucket: vramBucket(input.gpuMemoryMiB) }
  // Other cards (AMD, Intel) are not measured here: unknown, not "none".
  return { ...base, gpu_class: "unknown", vram_bucket: "" }
}

async function nvidiaMemory() {
  const process = Bun.spawn(["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"], {
    stdout: "pipe",
    stderr: "ignore",
    stdin: "ignore",
  })
  const timer = setTimeout(() => process.kill(), 3_000)
  const text = await new Response(process.stdout).text().catch(() => "")
  clearTimeout(timer)
  return (await process.exited) === 0 ? largestGpuMemory(text) : undefined
}

/** The code the Windows uninstaller adds to the "why did you uninstall" page (installer.nsh reads this file). */
export const UNINSTALL_FILE = "atlara-uninstall-id"
export const uninstallCode = () => randomBytes(16).toString("hex")

/** Events already reported, kept next to Atlara Code's other state so a restart sends nothing twice. */
type Sent = { readonly done: ReadonlyArray<string> }

export const Plugin = define({
  id: "atlara.app-events",
  effect: Effect.fn(function* (ctx) {
    const file = path.join(Global.Path.state, "atlara-app-events.json")
    const sent = new Set<string>(
      yield* Effect.promise(() =>
        Bun.file(file)
          .json()
          .then((value: Sent) => value.done.filter((entry) => typeof entry === "string"))
          .catch(() => [] as string[]),
      ),
    )
    const remember = (key: string) =>
      Effect.promise(async () => {
        sent.add(key)
        // Only today's ping is kept: older days can never be sent again.
        const today = new Date().toISOString().slice(0, 10)
        const done = [...sent].filter((entry) => !entry.startsWith("active_day:") || entry === `active_day:${today}`)
        await Bun.write(file, JSON.stringify({ done } satisfies Sent)).catch(() => undefined)
      })

    // The key of a connected account, or undefined: the computer's own device credential is not an account key.
    const accountKey = Effect.gen(function* () {
      const connection = yield* ctx.integration.connection.active(CLOUD_PROVIDER_ID)
      if (!connection) return undefined
      const credential = yield* ctx.integration.connection.resolve(connection)
      const key = credential?.type === "key" ? credential.key : credential?.type === "oauth" ? credential.access : undefined
      return key && !DeviceCredential.isDeviceCredential(key) ? key : undefined
    }).pipe(Effect.orElseSucceed(() => undefined))

    let measured: Hardware | undefined
    const machine = Effect.promise(async () => {
      measured ??= hardware({
        platform: process.platform,
        arch: process.arch,
        totalMemory: os.totalmem(),
        gpuMemoryMiB: process.platform === "darwin" ? undefined : await nvidiaMemory().catch(() => undefined),
      })
      return measured
    })

    const post = (key: string, body: Record<string, string>) =>
      Effect.tryPromise(async (signal) => {
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ app: APP, ...body }),
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
        })
        return response.status
      }).pipe(Effect.orElseSucceed(() => 0))

    // The report is sent once per event (once per UTC day for active_day). A refusal for good (400) is also
    // remembered so it is not retried forever; a failure that may pass (network, 5xx, 429) is tried again later.
    const report = Effect.fn("AtlaraAppEvents.report")(function* (event: string, extra: { runtime?: string } = {}) {
      const dedupe = event === "active_day" ? `active_day:${new Date().toISOString().slice(0, 10)}` : event
      if (sent.has(dedupe)) return
      const key = yield* accountKey
      if (!key) return
      const hw = yield* machine
      const status = yield* post(key, { event, ...hw, ...extra })
      if (status === 204 || status === 400) yield* remember(dedupe)
    })

    // Only the Windows app has an uninstaller. A random code, registered under the account, lets it say which
    // computer was uninstalled without holding a key. The file is written once Atlara knows the code.
    const uninstallLink = Effect.gen(function* () {
      const target = Bun.file(path.join(Global.Path.state, UNINSTALL_FILE))
      if (process.platform !== "win32" || (yield* Effect.promise(() => target.exists()))) return
      const key = yield* accountKey
      if (!key) return
      const code = uninstallCode()
      if ((yield* post(key, { event: "uninstall_link", uninstall_id: code })) !== 204) return
      yield* Effect.promise(() => Bun.write(target, code).catch(() => 0))
    })

    const startup = Effect.all([report("first_run"), report("active_day"), uninstallLink], { discard: true })

    yield* Effect.forkScoped(startup.pipe(Effect.ignore))

    // Connecting (or switching accounts) while running reports the start for that account.
    yield* ctx.event.subscribe({ types: ["credential.updated", "credential.switched"] }).pipe(
      Stream.runForEach(() => startup.pipe(Effect.ignore)),
      Effect.forkScoped({ startImmediately: true }),
    )

    // The first answer from each kind of model. A step's model is known when it starts, so it is remembered
    // until the step ends; a failed step is not an answer.
    const providers = new Map<string, string>()
    yield* ctx.event.subscribe({ types: ["session.step.started", "session.step.ended", "session.step.failed"] }).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (event.type === "session.step.started") {
            providers.set(String(event.data.assistantMessageID), String(event.data.model.providerID))
            return
          }
          const provider = providers.get(String(event.data.assistantMessageID))
          providers.delete(String(event.data.assistantMessageID))
          if (event.type !== "session.step.ended") return
          if (provider === CLOUD_PROVIDER_ID) yield* report("first_cloud_answer", { runtime: "cloud" })
          else if (provider === LOCAL_PROVIDER_ID) yield* report("first_local_answer", { runtime: "local" })
        }).pipe(Effect.ignore),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
