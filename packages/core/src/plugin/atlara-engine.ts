export * as AtlaraEnginePlugin from "./atlara-engine.js"

// ATLARA: "Atlara (this computer)" run by the Atlara Engine, without the Atlara app. The engine's models, their real
// windows and its address replace what the local profile says about the provider, and follow when a model is downloaded
// or removed. Where there is no engine (`@opencode/util/atlara-engine-release`) this only answers "off", and the local
// models come from the Atlara app as before.

import { define } from "@opencode/plugin/effect/plugin"
import { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { readableModelNames } from "@opencode/util/atlara-model-name"
import { Effect, Stream } from "effect"
import { AtlaraCodingLevels } from "../atlara-coding-levels.js"
import { AtlaraEngineLink } from "../atlara-engine-link.js"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { activeKey } from "./atlara-cloud-key.js"
import { outputLimit } from "./atlara-context-guard.js"
import { PROVIDER_ID } from "./atlara-local-explore.js"

const OFF: AtlaraEngine.State = { phase: "off", downloads: [] }

export const Plugin = define({
  id: "atlara.engine",
  effect: Effect.fn(function* (ctx) {
    const link = AtlaraEngineLink.enabled() ? AtlaraEngineLink.shared() : undefined
    const state = (): AtlaraEngine.State => {
      const now = link?.state() ?? OFF
      if (!now.choices) return now
      return {
        ...now,
        choices: now.choices.map((item) => {
          const coding = AtlaraCodingLevels.of(item.model)
          return coding === undefined ? item : { ...item, coding }
        }),
      }
    }
    const act = (work: (link: AtlaraEngineLink.Link) => Promise<void>) =>
      Effect.gen(function* () {
        if (!link) return OFF
        // What went wrong is for the person who pressed the button, so it is part of the answer.
        const error = yield* Effect.promise(() =>
          work(link).then(
            () => undefined,
            (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
          ),
        )
        return error === undefined ? state() : { ...state(), error }
      })
    yield* ctx.rpc
      .register(AtlaraEngine.Definition, {
        get: () => Effect.sync(state),
        download: (input) => act((link) => link.download(input.model)),
        choose: (input) => act((link) => link.choose(input.model)),
        cancel: (input) => act((link) => link.cancel(input.model)),
      })
      .pipe(Effect.orDie)
    if (!link) return

    // The engine is downloaded with the developer's account, which may be connected at any time.
    const account = activeKey(ctx).pipe(
      Effect.map((active) => active?.key),
      Effect.catchCause(() => Effect.succeed(undefined)),
      Effect.map((key) => link.useAccount(key ?? DeviceCredential.key(), key !== undefined)),
    )
    yield* ctx.event.subscribe({ types: ["integration.updated", "credential.updated", "credential.switched"] }).pipe(
      Stream.runForEach(() => account),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* account

    yield* ctx.provider.transform((providers) => {
      const { connection } = link.snapshot
      // One that codes too badly is only shown while it is the one that answers, for want of a better.
      const models = link.snapshot.models.filter(
        (item) => item.name === link.snapshot.model || AtlaraCodingLevels.enoughHere(item.name),
      )
      for (const id of [...(providers.get(PROVIDER_ID)?.models.keys() ?? [])]) providers.models.remove(PROVIDER_ID, id)
      if (!connection || models.length === 0) return
      providers.update(PROVIDER_ID, (provider) => {
        provider.name = "Atlara (this computer)"
        provider.activation = "enabled"
        provider.package = "@opencode/ai/providers/openai-compatible"
        provider.settings = { baseURL: `${connection.url}/v1`, provider: PROVIDER_ID, apiKey: "" }
        provider.integrationID = undefined
      })
      const names = readableModelNames(models.map((item) => item.name))
      for (const item of models) {
        providers.models.update(PROVIDER_ID, item.name, (model) => {
          model.modelID = Model.ID.make(item.name)
          model.name = names.get(item.name) ?? item.name
          model.capabilities = {
            tools: item.tools,
            input: ["text", ...(item.images ? ["image"] : [])],
            output: ["text"],
          }
          if (item.context === undefined) return
          model.limit.context = item.context
          model.limit.output = outputLimit(item.context, model.limit.output)
        })
      }
    })
    // The key is added here and not to the settings above, which every client of this service can read.
    yield* ctx.session.hook(
      "http.request",
      (event) =>
        Effect.sync(() => {
          const connection = link.snapshot.connection
          if (connection && new URL(event.request.url).origin === connection.url)
            event.request.headers.set("authorization", `Bearer ${connection.key}`)
        }),
      { providerID: Provider.ID.make(PROVIDER_ID) },
    )
    yield* ctx.model.transform((models) => {
      const model = process.env.ATLARA_CODE_MODEL?.trim() || link.snapshot.model
      if (model && !models.default.get()) models.default.set(PROVIDER_ID, model)
    })

    const follow = Effect.gen(function* () {
      let seen = ""
      while (true) {
        const now = link.modelsKey()
        if (now !== seen) {
          seen = now
          yield* ctx.provider.reload()
        }
        yield* Effect.promise((signal) => link.changed(seen, signal))
      }
    })
    yield* follow.pipe(
      Effect.catchCause((cause) => Effect.logWarning("Atlara engine models not followed", { cause })),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
