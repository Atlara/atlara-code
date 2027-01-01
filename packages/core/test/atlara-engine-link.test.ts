import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { AtlaraEngineLink } from "../src/atlara-engine-link"
import { engineStep, watchReply } from "../src/plugin/atlara-local-progress"
import { usesEngine } from "@opencode/util/atlara-engine-release"

const folders: string[] = []
const folder = () => {
  const made = mkdtempSync(path.join(tmpdir(), "atlara-engine-"))
  folders.push(made)
  return made
}
afterEach(() => folders.splice(0).forEach((made) => rmSync(made, { recursive: true, force: true })))

const program = new TextEncoder().encode("the engine")
const release = {
  version: "0.1.11",
  url: "https://example.com/engine.exe",
  sha256: createHash("sha256").update(program).digest("hex"),
}
const serving = (data: Uint8Array, calls: string[] = []) =>
  (async (_url: string, init: RequestInit) => {
    calls.push(new Headers(init.headers).get("authorization") ?? "")
    return new Response(new Uint8Array(data))
  }) as unknown as typeof fetch

describe("fetching the engine", () => {
  test("downloads it with the account's key, and removes earlier downloads", async () => {
    const own = folder()
    mkdirSync(path.join(own, "0.1.1"))
    const calls: string[] = []
    const input = { release, shared: folder(), folder: own, key: "k", fetcher: serving(program, calls) }
    expect(await AtlaraEngineLink.installed(input)).toBeUndefined()
    const file = await AtlaraEngineLink.install(input)
    expect(readFileSync(file, "utf8")).toBe("the engine")
    if (process.platform !== "win32") expect(statSync(file).mode & 0o111).not.toBe(0)
    expect(existsSync(path.join(own, "0.1.1"))).toBe(false)
    expect(await AtlaraEngineLink.installed(input)).toBe(file)
    expect(calls).toEqual(["Bearer k"])
  })

  test("uses the copy another Atlara app put here, only when it is the same program", async () => {
    const shared = folder()
    const copy = path.join(shared, "bin", release.version, AtlaraEngineLink.programName())
    mkdirSync(path.dirname(copy), { recursive: true })
    writeFileSync(copy, "something else", { mode: 0o755 })
    const input = { release, shared, folder: folder() }
    expect(await AtlaraEngineLink.installed(input)).toBeUndefined()
    writeFileSync(copy, program)
    expect(await AtlaraEngineLink.installed(input)).toBe(copy)
    if (process.platform === "win32") return
    chmodSync(copy, 0o644)
    expect(await AtlaraEngineLink.installed(input)).toBeUndefined()
  })

  test("says so when Atlara does not accept the key", async () => {
    const fetcher = (async () => new Response("", { status: 401 })) as unknown as typeof fetch
    const input = { release, shared: folder(), folder: folder(), key: "old", fetcher }
    expect(AtlaraEngineLink.install(input)).rejects.toBeInstanceOf(AtlaraEngineLink.NotSignedIn)
  })

  test("carries on where a lost connection stopped, however often, and also after a restart", async () => {
    const own = folder()
    const ranges: (string | null)[] = []
    let online = true
    // Three bytes at a time, then the connection breaks.
    const fetcher = (async (_url: string, init: RequestInit) => {
      if (!online) throw new Error("offline")
      const range = new Headers(init.headers).get("range")
      ranges.push(range)
      const from = Number(range?.match(/\d+/)?.[0] ?? 0)
      let sent = false
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent && from + 3 < program.length) return controller.error(new Error("reset"))
          if (sent) return controller.close()
          sent = true
          controller.enqueue(program.slice(from, from + 3))
          if (ranges.length === 2) online = false
        },
      })
      return new Response(body, { status: range ? 206 : 200 })
    }) as unknown as typeof fetch
    const input = { release, shared: folder(), folder: own, key: "k", fetcher }
    await expect(AtlaraEngineLink.install(input)).rejects.toThrow("Check your connection")
    online = true
    expect(readFileSync(await AtlaraEngineLink.install(input), "utf8")).toBe("the engine")
    expect(ranges).toEqual([null, "bytes=3-", "bytes=6-", "bytes=9-"])
  })

  test("a connection that goes silent ends the try instead of hanging", async () => {
    const fetcher = (async (_url: string, init: RequestInit) =>
      new Promise((_, reject) =>
        init.signal!.addEventListener("abort", () => reject(new Error("aborted"))),
      )) as unknown as typeof fetch
    const input = { release, shared: folder(), folder: folder(), key: "k", fetcher, stalledMs: 20 }
    await expect(AtlaraEngineLink.install(input)).rejects.toThrow("Check your connection")
  })

  test("never keeps a download with another fingerprint", async () => {
    const own = folder()
    const input = {
      release,
      shared: folder(),
      folder: own,
      key: "k",
      fetcher: serving(new TextEncoder().encode("changed")),
    }
    expect(AtlaraEngineLink.install(input)).rejects.toThrow("damaged")
    expect(existsSync(path.join(own, release.version))).toBe(false)
  })

  test("is used on a system with a published build or a program named for development", () => {
    expect(usesEngine({}, "win32", "x64", {})).toBe(false)
    expect(usesEngine({}, "win32", "arm64", { "win32-x64": release })).toBe(true)
    expect(usesEngine({ ATLARA_CODE_ENGINE_PROGRAM: "C:/engine.exe" }, "win32", "x64", {})).toBe(true)
    expect(usesEngine({}, "darwin", "arm64", { "win32-x64": release })).toBe(false)
    expect(usesEngine({}, "darwin", "arm64", { "darwin-arm64": release })).toBe(true)
    expect(usesEngine({}, "linux", "x64", { "linux-x64": release })).toBe(false)
  })

  test("uses the engine's own file name and folder on each system", () => {
    expect(AtlaraEngineLink.programName("darwin")).toBe("engine")
    expect(AtlaraEngineLink.programName("win32")).toBe("engine.exe")
    expect(AtlaraEngineLink.sharedFolder("darwin", "/Users/a")).toBe(
      path.join("/Users/a", "Library", "Application Support", "AtlaraEngine"),
    )
  })
})

describe("what the engine says", () => {
  test("only an address on this computer is accepted", () => {
    expect(AtlaraEngineLink.parseStart('{"url":"http://127.0.0.1:27800","key":"k","version":"1"}')).toEqual({
      url: "http://127.0.0.1:27800",
      key: "k",
      version: "1",
    })
    expect(() => AtlaraEngineLink.parseStart('{"url":"http://example.com","key":"k"}')).toThrow()
    expect(() => AtlaraEngineLink.parseStart('{"url":"http://127.0.0.1:1"}')).toThrow()
  })

  test("only models that chat and use tools are offered", () => {
    const models = AtlaraEngineLink.toModels(
      [
        { name: "a", chat: true, tools: true, images: true, context: 32768 },
        { name: "b", chat: true, tools: false },
        { name: "c", chat: false, tools: true },
      ],
      new Map([["a", 32768]]),
    )
    expect(models).toEqual([{ name: "a", tools: true, images: true, context: 32768 }])
  })

  test("a model that has not run yet is not trusted with the largest window it could have", () => {
    const entry = [{ name: "a", tools: true, context: 262144 }]
    expect(AtlaraEngineLink.toModels(entry, new Map())[0].context).toBe(16384)
    expect(AtlaraEngineLink.toModels([{ name: "a", tools: true }], new Map())[0].context).toBe(16384)
    expect(AtlaraEngineLink.toModels([{ ...entry[0], context: 8192 }], new Map())[0].context).toBe(8192)
    expect(AtlaraEngineLink.toModels(entry, new Map([["a", 44032]]))[0].context).toBe(44032)
  })

  test("a coding model that reads images comes first; without one another coding model answers", () => {
    const models = AtlaraEngineLink.toModels(
      [
        { name: "a", tools: true, images: true },
        { name: "b", tools: true },
      ],
      new Map(),
    )
    const download = { model: "c", size_gb: 2.7 }
    expect(AtlaraEngineLink.choose({ model: "a" }, { model: "b" }, models)).toEqual({ model: "a" })
    expect(AtlaraEngineLink.choose({ model: "", download }, { model: "b" }, models)).toEqual({
      model: "b",
      offer: { model: "c", sizeGB: 2.7 },
    })
    expect(AtlaraEngineLink.choose({ download: { model: "b" } }, { model: "b" }, models)).toEqual({ model: "b" })
    expect(AtlaraEngineLink.choose({}, {}, models)).toEqual({})
  })

  test("what it is doing for a request", () => {
    const loaded = (name: string, in_use: number, waiting = 0) => ({ loaded: [{ name, in_use, waiting }] })
    expect(engineStep({ loading: [{ name: "a:latest", fetched_bytes: 5 }] }, "a")).toEqual({
      phase: "loading",
      fetched: 5,
    })
    expect(engineStep(loaded("a", 1), "a")).toEqual({ phase: "reading" })
    expect(engineStep(loaded("a", 1, 1), "a")).toEqual({ phase: "waiting" })
    expect(engineStep(loaded("b", 1), "a")).toEqual({ phase: "waiting" })
    expect(engineStep(loaded("a", 0), "a")).toBeUndefined()
  })
})

describe("following a reply", () => {
  test("begins with the first event, not with a comment, and passes everything on", async () => {
    const said: string[] = []
    const parts = [": the model is loading\n\nda", 'ta: {"a":1}\n\n', "data: [DONE]\n\n"]
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        parts.forEach((part) => controller.enqueue(new TextEncoder().encode(part)))
        controller.close()
      },
    })
    const reply = watchReply(
      new Response(source),
      () => said.push("begun"),
      () => said.push("ended"),
    )
    expect(await reply.text()).toBe(parts.join(""))
    expect(said).toEqual(["begun", "ended"])
  })
})

test("a model download goes on by itself after a lost connection or a restart, and never against the developer", () => {
  const entry = (state: "downloading" | "done" | "failed" | "cancelled", code?: string) => [
    { model: "A:latest", state, code },
  ]
  expect(AtlaraEngineLink.carryOn("a", [], [])).toBe("ask")
  expect(AtlaraEngineLink.carryOn("a", entry("failed", "download_failed"), [])).toBe("ask")
  expect(AtlaraEngineLink.carryOn("a", entry("downloading"), [])).toBe("wait")
  expect(AtlaraEngineLink.carryOn("a", entry("done"), [])).toBe("arrived")
  expect(AtlaraEngineLink.carryOn("a", [], [{ name: "a", tools: true, images: false }])).toBe("arrived")
  expect(AtlaraEngineLink.carryOn("a", entry("failed", "disk_full"), [])).toBe("stop")
  expect(AtlaraEngineLink.carryOn("a", entry("cancelled"), [])).toBe("stop")
})

test("the model for this computer starts by itself once, and only for a developer who signed in here", () => {
  const input = { signedIn: true, before: false, offer: { model: "a" }, downloads: [] }
  expect(AtlaraEngineLink.startsItself(input)).toBe("a")
  expect(AtlaraEngineLink.startsItself({ ...input, signedIn: false })).toBeUndefined()
  expect(AtlaraEngineLink.startsItself({ ...input, before: true })).toBeUndefined()
  expect(AtlaraEngineLink.startsItself({ ...input, model: "b" })).toBeUndefined()
  expect(AtlaraEngineLink.startsItself({ ...input, wanted: "b" })).toBeUndefined()
  expect(AtlaraEngineLink.startsItself({ ...input, downloads: [{}] })).toBeUndefined()
  expect(AtlaraEngineLink.startsItself({ ...input, offer: undefined })).toBeUndefined()
})

describe("choosing another model", () => {
  const big = { model: "big", size_gb: 7 }
  const mid = { model: "mid", size_gb: 6 }
  const small = { model: "small", size_gb: 3 }
  const engineModel = (name: string) => ({ name, tools: true, images: true })

  test("lists the recommended model first, and each model once", () => {
    const list = AtlaraEngineLink.choicesFor({ download: mid, better: big, faster: small }, {}, [])
    expect(list).toEqual([
      { model: "mid", sizeGB: 6, kind: "recommended" },
      { model: "big", sizeGB: 7, kind: "capable" },
      { model: "small", sizeGB: 3, kind: "faster" },
    ])
    expect(AtlaraEngineLink.choicesFor({ download: small, better: small }, {}, [])).toHaveLength(1)
    expect(AtlaraEngineLink.choicesFor({}, {}, [])).toEqual([])
  })

  test("keeps the way back once the engine stops naming the others", () => {
    const kept = AtlaraEngineLink.choicesFor({ download: big, faster: mid }, {}, [])
    expect(AtlaraEngineLink.choicesFor({ model: "mid" }, {}, [engineModel("mid")], kept)).toEqual([
      { model: "big", sizeGB: 7, kind: "recommended" },
      { model: "mid", sizeGB: 0, kind: "faster" },
    ])
    // With none of them here, the engine's answer counts again.
    expect(AtlaraEngineLink.choicesFor({ download: small }, {}, [], kept)).toEqual([
      { model: "small", sizeGB: 3, kind: "recommended" },
    ])
  })

  test("the chosen model is offered until it is here, and then answers without offers of another", () => {
    const chosen = { model: "small", sizeGB: 3 }
    const advice = { model: "big", download: big }
    expect(AtlaraEngineLink.choose({ download: big }, {}, [], chosen)).toEqual({ offer: chosen })
    expect(AtlaraEngineLink.choose(advice, {}, [engineModel("big")], chosen)).toEqual({ model: "big", offer: chosen })
    expect(AtlaraEngineLink.choose(advice, {}, [engineModel("big"), engineModel("small:latest")], chosen)).toEqual({
      model: "small:latest",
    })
  })
})

describe("models that code too badly", () => {
  const level: Record<string, number> = { zero: 0, one: 1, two: 2 }
  const levels = { of: (name: string) => level[name], enoughHere: (name: string) => (level[name] ?? 1) >= 1 }
  const here = (name: string, images = false) => ({ name, tools: true, images })
  const good = (advice: Parameters<typeof AtlaraEngineLink.goodEnough>[0], models: ReturnType<typeof here>[] = []) =>
    AtlaraEngineLink.goodEnough(advice, models, levels)

  test("the next one named takes the place of a recommended one", () => {
    const [zero, one, two] = ["zero", "one", "two"].map((model) => ({ model }))
    expect(good({ download: zero, better: one })).toEqual({ download: one })
    expect(good({ download: zero, faster: one })).toEqual({ download: one })
    expect(good({ download: one, better: two, faster: zero })).toEqual({ download: one, better: two })
    expect(good({ download: zero })).toEqual({})
    expect(good({ download: { model: "unrated" } })).toEqual({ download: { model: "unrated" } })
  })

  test("an installed one gives way to the best other model here, else to a download", () => {
    expect(good({ model: "zero" }, [here("zero", true), here("two"), here("one", true)])).toEqual({ model: "one" })
    expect(good({ model: "zero", better: { model: "one" } }, [here("zero")])).toEqual({ download: { model: "one" } })
    expect(good({ model: "one", download: { model: "zero" } }, [here("one")])).toEqual({ model: "one" })
  })
})
