import { describe, expect, test } from "bun:test"
import { askFreeCredits, FREE_CREDITS_URL } from "./atlara-free-credits"

const answer = (response: () => Promise<Response>) => askFreeCredits(response)

describe("askFreeCredits", () => {
  test("promises credits only when Atlara says so", async () => {
    expect(await answer(async () => Response.json({ free_credits: true }))).toBe(true)
    expect(await answer(async () => Response.json({ free_credits: false }))).toBe(false)
    expect(await answer(async () => Response.json(null))).toBe(false)
  })

  test("an error, an older server or no network promises nothing", async () => {
    expect(await answer(async () => new Response("", { status: 404 }))).toBe(false)
    expect(await answer(async () => new Response("<html>"))).toBe(false)
    expect(await answer(() => Promise.reject(new Error("offline")))).toBe(false)
  })

  test("sends nothing but the request itself", async () => {
    const seen: [string, RequestInit][] = []
    await askFreeCredits(async (url, init) => (seen.push([url, init]), Response.json({})))
    expect(seen[0]?.[0]).toBe(FREE_CREDITS_URL)
    expect(Object.keys(seen[0]?.[1] ?? {})).toEqual(["signal"])
  })
})
