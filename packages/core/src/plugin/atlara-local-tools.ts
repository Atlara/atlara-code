export * as AtlaraLocalToolsPlugin from "./atlara-local-tools.js"

// ATLARA: sub-agents for cloud models only.
//
// A sub-agent (the `subagent` tool: Explore, General) lets a model hand a search or a side task to a helper
// with its own context. On a local model it costs twice: its definition sits in every prompt (the standing
// prompt is kept small and byte-stable so the model can reuse it), and each helper runs on the same machine,
// one after another. So the Atlara profile used to switch it off for every model, which also took it from
// capable cloud models: a tester on Atlara Cloud found the agent could not send helpers to explore a codebase,
// as OpenCode does.
//
// The profile now leaves the tool on, and this plugin removes it from requests to a model on this computer.

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"

/** Providers whose models run on this computer. */
export const LOCAL_PROVIDERS: ReadonlySet<string> = new Set(["atlara", "lmstudio", "ollama"])

/** Tools kept from local models. */
export const CLOUD_ONLY_TOOLS: ReadonlyArray<string> = ["subagent"]

/** Removes the cloud-only tools from a request's tool list when its model runs on this computer. */
export function dropCloudOnlyTools(providerID: string, tools: Record<string, unknown>): void {
  if (!LOCAL_PROVIDERS.has(providerID)) return
  for (const name of CLOUD_ONLY_TOOLS) delete tools[name]
}

export const Plugin = define({
  id: "atlara.local-tools",
  effect: Effect.fn(function* (ctx) {
    const hook = (event: { readonly model: { readonly providerID: string }; tools: Record<string, unknown> }) =>
      Effect.sync(() => dropCloudOnlyTools(String(event.model.providerID), event.tools))
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
})
