import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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
    expect(existsSync(path.join(own, "0.1.1"))).toBe(false)
    expect(await AtlaraEngineLink.installed(input)).toBe(file)
    expect(calls).toEqual(["Bearer k"])
  })

  test("uses the copy another Atlara app put here, only when it is the same program", async () => {
    const shared = folder()
    const copy = path.join(shared, "bin", release.version, "engine.exe")
    mkdirSync(path.dirname(copy), { recursive: true })
    writeFileSync(copy, "something else")
    const input = { release, shared, folder: folder() }
    expect(await AtlaraEngineLink.installed(input)).toBeUndefined()
    writeFileSync(copy, program)
    expect(await AtlaraEngineLink.installed(input)).toBe(copy)
  })

  test("says so when Atlara does not accept the key", async () => {
    const fetcher = (async () => new Response("", { status: 401 })) as unknown as typeof fetch
    const input = { release, shared: folder(), folder: folder(), key: "old", fetcher }
    expect(AtlaraEngineLink.install(input)).rejects.toBeInstanceOf(AtlaraEngineLink.NotSignedIn)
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

  test("is only used on Windows, with a published build or a program named for development", () => {
    expect(usesEngine({}, "win32", null)).toBe(false)
    expect(usesEngine({}, "win32", release)).toBe(true)
    expect(usesEngine({ ATLARA_CODE_ENGINE_PROGRAM: "C:/engine.exe" }, "win32", null)).toBe(true)
    expect(usesEngine({}, "darwin", release)).toBe(false)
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
