export * as AtlaraModelGuardPlugin from "./atlara-model-guard.js"

// ATLARA: a model removed in Atlara while Atlara Code still names it (a session's remembered model, or one
// offered before the model was deleted) makes the local runtime answer with a bare "model ... not found".
// Replace that reply with what to do: pick one of the models installed now, or download one in Atlara.

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { AtlaraEngineLink } from "../atlara-engine-link.js"
import { Provider } from "../provider.js"

const providerID = Provider.ID.make("atlara")
const ATLARA_MODELS = "http://127.0.0.1:27734/v1/models"

/** Whether an error reply says the requested model does not exist (Ollama, llama-server and Atlara wordings). */
export function isMissingModel(status: number, body: string): boolean {
  if (status < 400) return false
  return /model\b[^\n]{0,120}\b(not found|does not exist|not installed)|no such model|try pulling it/iu.test(body)
}

/** The message shown instead: names the installed models, or says none is installed. */
export function missingModelMessage(model: string, listed: ReadonlyArray<string>): string {
  const same = (id: string) =>
    id.toLowerCase().replace(/:latest$/u, "") === model.toLowerCase().replace(/:latest$/u, "")
  const installed = listed.filter((id) => !same(id))
  if (installed.length === 0)
    return `"${model}" is not installed in Atlara, and no other model is. Open Atlara, go to Models and download one, then restart Atlara Code.`
  const shown = installed.slice(0, 3).join(", ")
  const more = installed.length > 3 ? ` and ${installed.length - 3} more` : ""
  return `"${model}" is not installed in Atlara any more. Pick another model under the message box (installed: ${shown}${more}), or download it again in Atlara under Models.`
}

const installedModels = Effect.tryPromise(async () => {
  const response = await fetch(ATLARA_MODELS, { signal: AbortSignal.timeout(2_000) })
  if (!response.ok) return []
  const body = (await response.json()) as { data?: Array<{ id?: unknown }> }
  return (body.data ?? []).flatMap((model) => (typeof model.id === "string" ? [model.id] : []))
}).pipe(Effect.orElseSucceed((): string[] => []))

export const Plugin = define({
  id: "atlara.model-guard",
  effect: Effect.fn(function* (ctx) {
    if (AtlaraEngineLink.enabled()) return // the engine's own message already says what to do
    yield* ctx.session.hook(
      "http.response",
      Effect.fn(function* (event) {
        if (event.response.ok) return
        const body = yield* Effect.promise(() => event.response.clone().text()).pipe(Effect.orElseSucceed(() => ""))
        if (!isMissingModel(event.response.status, body)) return
        const message = missingModelMessage(String(event.model.id), yield* installedModels)
        void event.response.body?.cancel()
        event.response = Response.json(
          { error: { type: "model_not_found", message } },
          { status: event.response.status },
        )
      }),
      { providerID },
    )
  }),
})
