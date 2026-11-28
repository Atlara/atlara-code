export * as WebSearchAtlara from "./atlara.js"

// ATLARA: the built-in "Atlara" web search. Free and keyless for anyone running the Atlara app: the
// search runs on this computer through the Atlara agent (POST 127.0.0.1:27734/api/web-search), which
// asks DuckDuckGo directly, so the query never reaches Atlara's servers. Without the app running it
// explains how to get it, instead of failing silently.

import { define } from "@opencode/plugin/effect/plugin"
import type { WebSearch } from "@opencode/schema/websearch"
import { Effect } from "effect"

export const PROVIDER_ID = "atlara"
export const LOCAL_URL = "http://127.0.0.1:27734/api/web-search"
const MAX_RESULTS = 8
// The agent refuses queries over 500 characters; trim rather than fail.
const MAX_QUERY = 500
const TIMEOUT_MS = 30_000

export const NOT_RUNNING =
  "Atlara web search runs through the Atlara app, which is not running on this computer. Start Atlara " +
  "(or install it free from https://atlara.ai/download) and search again, or choose another search " +
  "provider in Settings."
export const TOO_OLD =
  "Atlara web search needs a newer Atlara app. Update Atlara (it updates itself, or download it again from " +
  "https://atlara.ai/download) and search again, or choose another search provider in Settings."

type AgentResult = { readonly title?: string; readonly url?: string; readonly snippet?: string }

/** The agent's answer in the web search tool's shape; entries without an http(s) URL are dropped. */
export function toResults(body: { results?: ReadonlyArray<AgentResult> }): WebSearch.Result[] {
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

export const search = (query: string, fetcher: typeof fetch = fetch) =>
  Effect.tryPromise({
    try: async () => {
      let response: Response
      try {
        response = await fetcher(LOCAL_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: query.trim().slice(0, MAX_QUERY), max_results: MAX_RESULTS }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        throw new Error(NOT_RUNNING)
      }
      // An Atlara app from before this search existed answers 404 (or 405) for the route.
      if (response.status === 404 || response.status === 405) throw new Error(TOO_OLD)
      const body = (await response.json().catch(() => ({}))) as {
        results?: AgentResult[]
        error?: { message?: string }
      }
      if (!response.ok) throw new Error(body.error?.message || `Atlara web search failed (HTTP ${response.status})`)
      return toResults(body)
    },
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })

export const Plugin = define({
  id: "atlara.websearch",
  effect: Effect.fn("WebSearchAtlara.Plugin")(function* (ctx) {
    yield* ctx.websearch.transform((editor) => {
      editor.add({ id: PROVIDER_ID, name: "Atlara (free with the Atlara app)", execute: (input) => search(input.query) })
    })
  }),
})
