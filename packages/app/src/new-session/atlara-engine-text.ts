// ATLARA: the words for a model on this computer that Atlara Code runs itself: being offered, downloaded, or not
// possible. Kept apart so it can be tested without a window (`atlara-setup-dialog.tsx`, `view.tsx`).

import type { AtlaraEngine } from "@opencode/schema/atlara-engine"
import { modelName } from "./atlara-setup-rules"

const size = (gb: number) => (gb > 0 ? ` (${gb >= 10 ? Math.round(gb) : gb.toFixed(1)} GB)` : "")

const percent = (item: AtlaraEngine.Download) =>
  item.total > 0 ? Math.min(99, Math.floor((item.done / item.total) * 100)) : 0

const running = (engine: AtlaraEngine.State) => engine.downloads.find((item) => item.state === "downloading")

/** Why the offered model is not here after all, with its readable name; undefined when nothing went wrong. */
const problem = (engine: AtlaraEngine.State, model: string) => {
  const failed = engine.downloads.find((item) => item.state === "failed" && item.model === model)
  return (failed?.error ?? engine.error)?.replaceAll(model, modelName(model))
}

export type EngineNote = {
  readonly title: string
  readonly text: string
  /** The button that downloads `engine.offer`; absent when there is nothing to press. */
  readonly action?: string
}

/** The first launch's note while no model on this computer can be used yet. */
export function engineNote(engine: AtlaraEngine.State | undefined): EngineNote | undefined {
  if (!engine) return undefined
  const download = running(engine)
  if (download)
    return {
      title: `Downloading ${modelName(download.model)}: ${percent(download)}%`,
      text: "It goes on in the background. You can carry on.",
    }
  if (engine.offer) {
    const reason = problem(engine, engine.offer.model)
    return {
      title: `For this computer: ${modelName(engine.offer.model)}${size(engine.offer.sizeGB)}`,
      text: reason ?? "Chosen for coding on this computer. It downloads in the background while you work.",
      action: reason ? "Try again" : "Download",
    }
  }
  if (engine.phase === "failed")
    return { title: "Models on this computer aren't ready", text: engine.error ?? "Atlara Code keeps trying." }
  if (engine.phase === "account" && engine.error) return { title: "Sign in again", text: engine.error }
  // Asked for once an account is connected, so the engine is about to be fetched.
  if (engine.phase === "preparing" || engine.phase === "account")
    return { title: "Checking what this computer can run…", text: "This takes a moment the first time." }
  return {
    title: "No coding model fits this computer",
    text: "It needs more free memory or disk space. Atlara's cloud models work on any computer.",
  }
}

/** Said when a message is sent before the model on this computer can answer; undefined when it is not on its way. */
export function engineWait(engine: AtlaraEngine.State | undefined): { title: string; description: string } | undefined {
  if (!engine || engine.model) return undefined
  const download = running(engine)
  if (download)
    return {
      title: `${modelName(download.model)} is still downloading: ${percent(download)}%`,
      description: "Your message stays here. Send it when the download is done.",
    }
  if (engine.phase === "account")
    return {
      title: engine.error ?? "No model is connected yet",
      description:
        "Sign up free or sign in for models on this computer and in the cloud, or connect your own provider in Settings > Providers. Your message stays here.",
    }
  if (engine.phase === "preparing")
    return {
      title: "Still checking what this computer can run",
      description: "Your message stays here. Try again in a moment.",
    }
  return undefined
}

export type EngineTip = { readonly text: string; readonly download?: string }

/** The new-session screen's line; undefined when there is nothing to say about models on this computer. */
export function engineTip(engine: AtlaraEngine.State | undefined): EngineTip | undefined {
  if (!engine) return undefined
  const download = running(engine)
  if (download) return { text: `Downloading ${modelName(download.model)} for this computer: ${percent(download)}%` }
  if (engine.offer) {
    const name = modelName(engine.offer.model)
    const reason = problem(engine, engine.offer.model)
    if (reason) return { text: reason, download: engine.offer.model }
    const what = engine.model ? "A better coding model for this computer" : "Code offline with a model on this computer"
    return { text: `${what}: download ${name}${size(engine.offer.sizeGB)}`, download: engine.offer.model }
  }
  if (engine.phase === "failed" && !engine.model && engine.error) return { text: engine.error }
  return undefined
}

export type EngineRow = {
  readonly name: string
  readonly status: string
  /** What pressing the row's button does; absent when there is nothing to press. */
  readonly action?: { readonly label: string; readonly download: string } | { readonly label: string }
}

/** The model picker's line for a model on this computer that can't be picked yet; undefined when there is none. */
export function engineRow(engine: AtlaraEngine.State | undefined): EngineRow | undefined {
  if (!engine) return undefined
  const download = running(engine)
  if (download) return { name: modelName(download.model), status: `Downloading ${percent(download)}%` }
  if (engine.model) return undefined
  if (engine.offer) {
    const model = engine.offer.model
    const reason = problem(engine, model)
    return {
      name: modelName(model),
      status: reason ?? (engine.offer.sizeGB > 0 ? size(engine.offer.sizeGB).trim().slice(1, -1) : ""),
      action: { label: reason ? "Try again" : "Download", download: model },
    }
  }
  if (engine.phase === "account")
    return {
      name: "Models on this computer",
      status: engine.error ?? "Need a free account",
      action: { label: "Sign up or sign in" },
    }
  if (engine.phase === "preparing") return { name: "Checking what this computer can run…", status: "" }
  if (engine.phase === "failed") return { name: "Models on this computer aren't ready", status: engine.error ?? "" }
  return undefined
}

const KIND: Readonly<Record<AtlaraEngine.Choice["kind"], string>> = {
  recommended: "Recommended",
  capable: "More capable, slower",
  faster: "Smaller and faster",
}

/** The models the developer can choose between for this computer, and which of them is here or on its way. */
export function engineChoices(engine: AtlaraEngine.State | undefined) {
  const current = engine && (running(engine)?.model ?? engine.offer?.model ?? engine.model)
  return (engine?.choices ?? []).map((item) => ({
    model: item.model,
    name: modelName(item.model),
    note: `${KIND[item.kind]}${item.sizeGB > 0 ? ` ·${size(item.sizeGB).replace(/[()]/g, "")}` : " · on this computer"}`,
    coding: item.coding,
    current: item.model === current,
  }))
}
