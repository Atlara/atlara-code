import { beforeEach, describe, expect, test } from "bun:test"
import { Effect, Exit } from "effect"
import {
  APP_NOTE,
  DDG_HTML_URL,
  DDG_LITE_URL,
  LOCAL_URL,
  ddgTarget,
  parseDDGHTML,
  parseDDGLite,
  resetNote,
  search,
  toResults,
} from "../src/plugin/websearch/atlara"

const HTML_PAGE = `<div class="result">
 <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgo.dev%2Fdoc%2F&amp;rut=x">The <b>Go</b> Documentation</a>
 <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgo.dev%2Fdoc%2F">Learn &amp; build with <b>Go</b>.</a>
</div>
<div class="result result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a></div>
<div class="result"><a class="result__a" href="https://pkg.go.dev/">Go Packages</a></div>`

const LITE_PAGE = `<table>
<tr><td><a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa" class='result-link'>Example A</a></td></tr>
<tr><td class='result-snippet'>First <b>snippet</b></td></tr>
<tr><td><a href="javascript:alert(1)" class='result-link'>Bad</a></td></tr>
<tr><td class='result-snippet'>Bad snippet</td></tr>
<tr><td><a href="https://example.org/b" class='result-link'>Example B</a></td></tr>
<tr><td class='result-snippet'>Second</td></tr>
</table>`

type Route = (init: RequestInit) => Response | Promise<Response>
/** A fake fetch that answers by URL; an unlisted URL behaves like nothing listening there. */
function fake(routes: Record<string, Route>) {
  const calls: string[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push(url)
    const route = routes[url]
    if (!route) throw new TypeError("fetch failed")
    return route(init)
  }) as unknown as typeof fetch
  return { fetcher, calls }
}
const run = (fetcher: typeof fetch, query = "golang errors") => Effect.runPromiseExit(search(query, fetcher))
const value = <A>(exit: Exit.Exit<A, unknown>) => (Exit.isSuccess(exit) ? exit.value : undefined)
const message = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? String((exit.cause as any).error?.message ?? exit.cause) : ""

beforeEach(() => resetNote())

describe("Atlara web search through the Atlara app", () => {
  test("maps results and drops entries without an http(s) URL", () => {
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

  test("asks the app and does not search DuckDuckGo itself", async () => {
    let body = ""
    const { fetcher, calls } = fake({
      [LOCAL_URL]: (init) => {
        body = String(init.body)
        return new Response(JSON.stringify({ results: [{ title: "Go", url: "https://go.dev" }] }))
      },
    })
    expect(value(await run(fetcher))).toEqual([{ url: "https://go.dev", title: "Go", time: {} }])
    expect(calls).toEqual([LOCAL_URL])
    expect(JSON.parse(body)).toMatchObject({ query: "golang errors" })
  })

  test("trims a query longer than the agent accepts", async () => {
    let sent = ""
    const { fetcher } = fake({
      [LOCAL_URL]: (init) => {
        sent = JSON.parse(String(init.body)).query
        return new Response(JSON.stringify({ results: [] }))
      },
    })
    await run(fetcher, "x".repeat(800))
    expect(sent.length).toBe(500)
  })

  test("passes the app's own search error through", async () => {
    const { fetcher, calls } = fake({
      [LOCAL_URL]: () =>
        new Response(JSON.stringify({ error: { message: "web search unavailable: duckduckgo answered HTTP 429" } }), {
          status: 502,
        }),
    })
    expect(message(await run(fetcher))).toContain("HTTP 429")
    expect(calls).toEqual([LOCAL_URL])
  })
})

describe("Atlara web search without the app", () => {
  test("searches DuckDuckGo itself when the app is not running, with the app note once", async () => {
    const { fetcher, calls } = fake({ [DDG_HTML_URL]: () => new Response(HTML_PAGE) })
    const first = value(await run(fetcher))!
    expect(calls).toEqual([LOCAL_URL, DDG_HTML_URL])
    expect(first.map((r) => r.url)).toEqual(["https://go.dev/doc/", "https://pkg.go.dev/"])
    expect(first[0].content).toBe(`Learn & build with Go.\n\n${APP_NOTE}`)
    const second = value(await run(fetcher))!
    expect(second[0].content).toBe("Learn & build with Go.")
  })

  test("falls back the same way when the app is too old for the route", async () => {
    const { fetcher, calls } = fake({
      [LOCAL_URL]: () => new Response("404 page not found", { status: 404 }),
      [DDG_HTML_URL]: () => new Response(HTML_PAGE),
    })
    expect(value(await run(fetcher))!.length).toBe(2)
    expect(calls).toEqual([LOCAL_URL, DDG_HTML_URL])
  })

  test("uses the Lite page when the HTML page is rate-limited", async () => {
    let form = ""
    const { fetcher } = fake({
      [DDG_HTML_URL]: () => new Response("", { status: 429 }),
      [DDG_LITE_URL]: (init) => {
        form = String(init.body)
        return new Response(LITE_PAGE)
      },
    })
    expect(value(await run(fetcher))!.map((r) => r.url)).toEqual(["https://example.com/a", "https://example.org/b"])
    expect(form).toBe("q=golang+errors")
  })

  test("no matches is an empty list, an outage is an error", async () => {
    const empty = fake({
      [DDG_HTML_URL]: () => new Response("<html>No results</html>"),
      [DDG_LITE_URL]: () => new Response("<html>No results</html>"),
    })
    expect(value(await run(empty.fetcher))).toEqual([])
    const down = fake({
      [DDG_HTML_URL]: () => new Response("", { status: 503 }),
      [DDG_LITE_URL]: () => new Response("", { status: 503 }),
    })
    expect(message(await run(down.fetcher))).toContain("Web search is unavailable right now")
  })
})

describe("DuckDuckGo page parsing", () => {
  test("HTML page: titles, unwrapped links and snippets; ads dropped", () => {
    expect(parseDDGHTML(HTML_PAGE)).toEqual([
      { title: "The Go Documentation", url: "https://go.dev/doc/", snippet: "Learn & build with Go." },
      { title: "Go Packages", url: "https://pkg.go.dev/" },
    ])
    expect(parseDDGHTML(HTML_PAGE, 1).length).toBe(1)
  })

  test("Lite page: snippets stay aligned after a dropped link", () => {
    expect(parseDDGLite(LITE_PAGE)).toEqual([
      { title: "Example A", url: "https://example.com/a", snippet: "First snippet" },
      { title: "Example B", url: "https://example.org/b", snippet: "Second" },
    ])
  })

  test("only http(s) links outside DuckDuckGo are kept", () => {
    expect(ddgTarget("//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.dev%2F")).toBe("https://a.dev/")
    expect(ddgTarget("https://duckduckgo.com/settings")).toBeUndefined()
    expect(ddgTarget("javascript:alert(1)")).toBeUndefined()
    expect(ddgTarget("not a url")).toBeUndefined()
  })
})
