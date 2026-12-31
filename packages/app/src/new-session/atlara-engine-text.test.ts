import { describe, expect, test } from "bun:test"
import { engineNote, engineRow, engineTip, engineWait } from "./atlara-engine-text"

const ready = { phase: "ready" as const, downloads: [] }
const offer = { model: "qwen3.5:2b-q4_K_M", sizeGB: 2.74 }
const download = (state: "downloading" | "failed", error?: string) => ({
  model: offer.model,
  state,
  done: 43,
  total: 100,
  ...(error ? { error } : {}),
})

describe("a model on this computer, run by Atlara Code", () => {
  test("offers the model with its size", () => {
    expect(engineNote({ ...ready, offer })).toMatchObject({
      title: "For this computer: Qwen3.5 2B (2.7 GB)",
      action: "Download",
    })
    expect(engineTip({ ...ready, offer })).toEqual({
      text: "Code offline with a model on this computer: download Qwen3.5 2B (2.7 GB)",
      download: offer.model,
    })
    expect(engineTip({ ...ready, offer, model: "small:1b" })?.text).toStartWith("A better coding model")
  })

  test("shows how far a download is, with nothing to press", () => {
    const engine = { ...ready, offer, downloads: [download("downloading")] }
    expect(engineNote(engine)).toMatchObject({ title: "Downloading Qwen3.5 2B: 43%" })
    expect(engineNote(engine)?.action).toBeUndefined()
    expect(engineTip(engine)).toEqual({ text: "Downloading Qwen3.5 2B for this computer: 43%" })
  })

  test("a message sent too early is told what it waits for", () => {
    const engine = { ...ready, offer, downloads: [download("downloading")] }
    expect(engineWait(engine)?.title).toBe("Qwen3.5 2B is still downloading: 43%")
    expect(engineWait({ phase: "preparing", downloads: [] })?.title).toContain("Still checking")
    const refused = { phase: "account" as const, downloads: [], error: "Sign in again." }
    expect(engineNote(refused)?.text).toBe("Sign in again.")
    expect(engineWait(refused)?.title).toBe("Sign in again.")
    expect(engineWait({ phase: "account", downloads: [] })?.description).toContain("Sign up free")
    expect(engineWait({ ...engine, model: "small:1b" })).toBeUndefined()
    expect(engineWait({ ...ready, offer })).toBeUndefined()
    expect(engineWait(undefined)).toBeUndefined()
  })

  test("says why a download failed and offers it again", () => {
    const engine = { ...ready, offer, downloads: [download("failed", "The disk is full. Free up some space.")] }
    expect(engineNote(engine)).toMatchObject({ text: "The disk is full. Free up some space.", action: "Try again" })
    expect(engineTip(engine)?.download).toBe(offer.model)
    const named = { ...engine, downloads: [download("failed", `The download of ${offer.model} did not finish.`)] }
    expect(engineTip(named)?.text).toBe("The download of Qwen3.5 2B did not finish.")
  })

  test("starting, failing and nothing that fits are told apart", () => {
    expect(engineNote({ phase: "preparing", downloads: [] })?.title).toContain("Checking")
    expect(engineNote({ phase: "failed", error: "No connection.", downloads: [] })?.text).toBe("No connection.")
    expect(engineNote(ready)?.title).toBe("No coding model fits this computer")
    expect(engineTip(ready)).toBeUndefined()
    expect(engineTip(undefined)).toBeUndefined()
  })
})

test("the model picker shows a model that is on its way, and nothing once one is ready", () => {
  const offer = { model: "qwen3.5:2b-q4_K_M", sizeGB: 2.7 }
  const ready = { phase: "ready" as const, downloads: [] }
  const downloads = [{ model: offer.model, state: "downloading" as const, done: 31, total: 100 }]
  expect(engineRow({ ...ready, offer, downloads })).toEqual({ name: "Qwen3.5 2B", status: "Downloading 31%" })
  expect(engineRow({ ...ready, offer })).toEqual({
    name: "Qwen3.5 2B",
    status: "2.7 GB",
    action: { label: "Download", download: offer.model },
  })
  expect(engineRow({ phase: "account", downloads: [] })?.action?.label).toBe("Sign up or sign in")
  expect(engineRow({ ...ready, offer, model: "small:1b" })).toBeUndefined()
  expect(engineRow(ready)).toBeUndefined()
  expect(engineRow(undefined)).toBeUndefined()
})
