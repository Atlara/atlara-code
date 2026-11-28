import { describe, expect, test } from "bun:test"
import { Effect, Exit } from "effect"
import { LOCAL_URL, NOT_RUNNING, TOO_OLD, search, toResults } from "../src/plugin/websearch/atlara"

const run = (fetcher: typeof fetch) => Effect.runPromiseExit(search("golang errors", fetcher))
const message = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? String((exit.cause as any).error?.message ?? exit.cause) : ""

describe("Atlara web search", () => {
  test("maps the agent's results and drops entries without an http(s) URL", () => {
    expect(
      toResults({
        results: [
          { title: " Go ", url: "https://go.dev", snippet: " docs " },
          { title: "bad", url: "javascript:alert(1)" },
          { url: "http://example.com" },
        ],
      }),
    ).toEqual([
      { url: "https://go.dev", title: "Go", content: "docs", time: {} },
      { url: "http://example.com", time: {} },
    ])
  })

  test("asks the local agent with the query", async () => {
    let seen: { url?: string; body?: string } = {}
    const exit = await run((async (url: string, init: RequestInit) => {
      seen = { url, body: String(init.body) }
      return new Response(JSON.stringify({ results: [{ title: "Go", url: "https://go.dev" }] }))
    }) as typeof fetch)
    expect(Exit.isSuccess(exit) && exit.value).toEqual([{ url: "https://go.dev", title: "Go", time: {} }])
    expect(seen.url).toBe(LOCAL_URL)
    expect(JSON.parse(seen.body!)).toMatchObject({ query: "golang errors" })
  })

  test("trims a query longer than the agent accepts", async () => {
    let sent = ""
    await Effect.runPromiseExit(
      search("x".repeat(800), (async (_url: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body)).query
        return new Response(JSON.stringify({ results: [] }))
      }) as typeof fetch),
    )
    expect(sent.length).toBe(500)
  })

  test("explains when the Atlara app is not running", async () => {
    const exit = await run((async () => {
      throw new TypeError("fetch failed")
    }) as unknown as typeof fetch)
    expect(message(exit)).toContain(NOT_RUNNING.slice(0, 40))
  })

  test("explains when the Atlara app is too old to search", async () => {
    const exit = await run((async () => new Response("404 page not found", { status: 404 })) as unknown as typeof fetch)
    expect(message(exit)).toContain(TOO_OLD.slice(0, 40))
  })

  test("passes the agent's own error through", async () => {
    const exit = await run((async () =>
      new Response(JSON.stringify({ error: { message: "web search unavailable: duckduckgo answered HTTP 429" } }), {
        status: 502,
      })) as unknown as typeof fetch)
    expect(message(exit)).toContain("HTTP 429")
  })
})
