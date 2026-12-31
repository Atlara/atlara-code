import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { watchEngine } from "@/new-session/atlara-engine"

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const offer = { model: "small:1b", sizeGB: 1 }

function watching(get: () => object, download: (model: string) => object) {
  const rpc = { get: async () => get(), download: async (input: { model: string }) => download(input.model) }
  const sdk = { api: { rpc: () => rpc } } as unknown as NonNullable<ReturnType<Parameters<typeof watchEngine>[0]>>
  return createRoot((dispose) => ({ dispose, engine: watchEngine(() => sdk) }))
}

test("a model asked for while the computer is checked is downloaded once it is known", async () => {
  const asked: string[] = []
  let state: object = { phase: "preparing", downloads: [] }
  const { dispose, engine } = watching(
    () => state,
    (model) => (asked.push(model), state),
  )
  engine.want(true)
  await pause(50)
  expect(asked).toEqual([])
  state = { phase: "ready", downloads: [], offer }
  await pause(3500)
  expect(asked).toEqual(["small:1b"])
  dispose()
}, 10_000)

test("why a download was refused stays until the next try", async () => {
  const ready = { phase: "ready", downloads: [], offer }
  let answer: object = { ...ready, error: "Not enough disk space." }
  const { dispose, engine } = watching(
    () => ready,
    () => answer,
  )
  await pause(50)
  await engine.download("small:1b")
  await pause(2000)
  expect(engine.state()?.error).toBe("Not enough disk space.")
  answer = ready
  await engine.download("small:1b")
  expect(engine.state()?.error).toBeUndefined()
  dispose()
}, 10_000)
