export * as WebSearchAtlara from "./atlara.js"

// ATLARA: the built-in "Atlara" web search: free, no key. It reads DuckDuckGo's HTML page, then its Lite page, from this
// computer. The query goes straight to DuckDuckGo and never reaches Atlara's servers.

import { define } from "@opencode/plugin/effect/plugin"
import type { WebSearch } from "@opencode/schema/websearch"
import { Effect } from "effect"

export const PROVIDER_ID = "atlara"
export const DDG_HTML_URL = "https://html.duckduckgo.com/html/"
export const DDG_LITE_URL = "https://lite.duckduckgo.com/lite/"
const MAX_RESULTS = 8
const MAX_QUERY = 500
const DDG_TIMEOUT_MS = 12_000
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

type SearchResult = { readonly title?: string; readonly url?: string; readonly snippet?: string }

/** Results in the web search tool's shape; entries without an http(s) URL are dropped. */
export function toResults(body: { results?: ReadonlyArray<SearchResult> }): WebSearch.Result[] {
  return (body.results ?? []).flatMap((result) => {
    const url = result.url?.trim()
    if (!url || !/^https?:\/\//i.test(url)) return []
    return [
      {
        url,
        ...(result.title?.trim() ? { title: result.title.trim() } : {}),
        ...(result.snippet?.trim() ? { content: result.snippet.trim() } : {}),
        time: {},
      },
    ]
  })
}

const decodeEntities = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")

const text = (html: string) =>
  decodeEntities(html.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim()

const hasClass = (attrs: string, name: string) =>
  (attrs.match(/\bclass\s*=\s*['"]([^'"]*)['"]/i)?.[1] ?? "").split(/\s+/).includes(name)

const hrefOf = (attrs: string) => attrs.match(/\bhref\s*=\s*['"]([^'"]+)['"]/i)?.[1]

/** Unwraps DuckDuckGo's redirect (//duckduckgo.com/l/?uddg=<url>); keeps http(s) links that are not its own. */
export function ddgTarget(href: string): string | undefined {
  let raw = decodeEntities(href.trim())
  if (raw.startsWith("//")) raw = "https:" + raw
  let url: URL
  try {
    url = new URL(raw)
    if (url.hostname.endsWith("duckduckgo.com")) {
      const target = url.searchParams.get("uddg")
      if (!target) return undefined
      url = new URL(target)
    }
  } catch {
    return undefined
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname.endsWith("duckduckgo.com"))
    return undefined
  return url.toString()
}

const anchors = (page: string) =>
  Array.from(page.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi), (m) => ({ attrs: m[1], inner: m[2] }))

/** html.duckduckgo.com: `a.result__a` titles, each followed by its `a.result__snippet`. */
export function parseDDGHTML(page: string, max = MAX_RESULTS): SearchResult[] {
  const all = anchors(page)
  const out: SearchResult[] = []
  all.forEach((a, i) => {
    if (out.length >= max || !hasClass(a.attrs, "result__a")) return
    const href = hrefOf(a.attrs)
    const url = href && ddgTarget(href)
    const title = text(a.inner)
    if (!url || !title) return
    let snippet: string | undefined
    for (const next of all.slice(i + 1)) {
      if (hasClass(next.attrs, "result__a")) break
      if (hasClass(next.attrs, "result__snippet")) {
        snippet = text(next.inner)
        break
      }
    }
    out.push({ title, url, ...(snippet ? { snippet } : {}) })
  })
  return out
}

/** lite.duckduckgo.com: `a.result-link` titles and `td.result-snippet` snippets, in matching order. */
export function parseDDGLite(page: string, max = MAX_RESULTS): SearchResult[] {
  const links = anchors(page).filter((a) => hasClass(a.attrs, "result-link"))
  const snippets = Array.from(
    page.matchAll(/<td[^>]+class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi),
    (m) => m[1],
  )
  const out: SearchResult[] = []
  links.forEach((link, i) => {
    if (out.length >= max) return
    const href = hrefOf(link.attrs)
    const url = href && ddgTarget(href)
    const title = text(link.inner)
    if (!url || !title) return // a skipped result still occupies its snippet slot (index i)
    const snippet = snippets[i] === undefined ? undefined : text(snippets[i])
    out.push({ title, url, ...(snippet ? { snippet } : {}) })
  })
  return out
}

async function directSearch(query: string, fetcher: typeof fetch): Promise<SearchResult[]> {
  const engines = [
    { name: "DuckDuckGo", url: DDG_HTML_URL, parse: parseDDGHTML },
    { name: "DuckDuckGo Lite", url: DDG_LITE_URL, parse: parseDDGLite },
  ]
  let lastError = ""
  let answered = false
  for (const engine of engines) {
    try {
      const response = await fetcher(engine.url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT },
        body: new URLSearchParams({ q: query }).toString(),
        signal: AbortSignal.timeout(DDG_TIMEOUT_MS),
      })
      if (!response.ok) {
        lastError = `${engine.name} answered HTTP ${response.status}`
        continue
      }
      const results = engine.parse(await response.text())
      if (results.length > 0) return results
      answered = true // empty: the HTML page comes back empty when rate-limited, so try Lite
    } catch (error) {
      lastError = `${engine.name}: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  if (answered) return []
  throw new Error(
    `Web search is unavailable right now (${lastError}). Try again shortly, or choose another search provider in Settings.`,
  )
}

export const search = (query: string, fetcher: typeof fetch = fetch) =>
  Effect.tryPromise({
    try: async () => toResults({ results: await directSearch(query.trim().slice(0, MAX_QUERY), fetcher) }),
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })

export const Plugin = define({
  id: "atlara.websearch",
  effect: Effect.fn("WebSearchAtlara.Plugin")(function* (ctx) {
    yield* ctx.websearch.transform((editor) => {
      editor.add({ id: PROVIDER_ID, name: "Atlara (free, no key)", execute: (input) => search(input.query) })
    })
  }),
})
