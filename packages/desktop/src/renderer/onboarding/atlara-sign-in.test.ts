import { describe, expect, test } from "bun:test"
import { signInInBrowser, type SignInApi } from "./atlara-sign-in"

type Status = Awaited<ReturnType<SignInApi["status"]>>["data"]

function stand(statuses: Status[]) {
  const seen = { opened: [] as string[], cancelled: 0 }
  const api: SignInApi = {
    connect: async () => ({ data: { attemptID: "attempt", url: "https://cloud.atlara.ai/connect/app?x=1" } }),
    status: async () => ({ data: statuses.shift() ?? { status: "pending" } }),
    cancel: async () => void seen.cancelled++,
  }
  return { api, seen }
}

describe("connect in browser", () => {
  test("opens the page and waits for Allow", async () => {
    const { api, seen } = stand([{ status: "pending" }, { status: "complete" }])
    await signInInBrowser(api, (url) => seen.opened.push(url), new AbortController().signal, 1)
    expect(seen.opened).toEqual(["https://cloud.atlara.ai/connect/app?x=1"])
    expect(seen.cancelled).toBe(0)
  })

  test("gives the reason when it fails or times out", async () => {
    const failed = stand([{ status: "failed", message: "You did not allow the connection." }])
    await expect(signInInBrowser(failed.api, () => {}, new AbortController().signal, 1)).rejects.toThrow(
      "You did not allow the connection.",
    )
    const expired = stand([{ status: "expired" }])
    await expect(signInInBrowser(expired.api, () => {}, new AbortController().signal, 1)).rejects.toThrow("timed out")
  })

  test("cancelling stops the wait and the attempt", async () => {
    const { api, seen } = stand([])
    const stop = new AbortController()
    await signInInBrowser(api, () => setTimeout(() => stop.abort(), 5), stop.signal, 1)
    expect(seen.cancelled).toBe(1)
  })
})
