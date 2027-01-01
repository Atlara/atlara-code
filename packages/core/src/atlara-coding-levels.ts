export * as AtlaraCodingLevels from "./atlara-coding-levels.js"

// ATLARA: how well each of Atlara's models codes, 0 to 5, as the catalogue says, and the least that is shown here. A
// model Atlara has not rated is always shown. The levels are kept on disk, so that they also count offline.

import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { plainCopy } from "@opencode/util/atlara-model-name"
import { Path } from "@opencode/util/global"

/** The least for a model that costs credits. */
const MIN_CLOUD = 2
/** The least for a model on this computer: a small one is accepted where nothing larger runs. */
const MIN_LOCAL = 1

const file = () => path.join(Path.data, "atlara-coding-levels.json")

let levels: Readonly<Record<string, number>> = {}
let asked = false
const listeners = new Set<() => void>()

export const current = () => levels
export const of = (model: string): number | undefined => levels[model] ?? levels[plainCopy(model)]
export const enoughForCloud = (level: number | undefined) => level === undefined || level >= MIN_CLOUD
export const enoughHere = (model: string) => (of(model) ?? MIN_LOCAL) >= MIN_LOCAL

/** Whether the catalogue has answered, or failed to, since Atlara Code started. */
export const settled = () => asked

export function onChange(listener: () => void) {
  listeners.add(listener)
}

/** Takes the catalogue's levels; undefined when it could not be read, which leaves the ones known before. */
export function use(next: Readonly<Record<string, number>> | undefined) {
  asked = true
  if (next && Object.keys(next).length > 0) {
    levels = next
    void writeFile(file(), JSON.stringify(next)).catch(() => {})
  }
  for (const listener of listeners) listener()
}

/** Reads the levels of the last time there was a connection. */
export async function load(from = file()) {
  const known = await readFile(from, "utf8")
    .then((text) => JSON.parse(text) as unknown)
    .catch(() => undefined)
  // The catalogue may have answered in the meantime. When it could not be read, these still count.
  if (Object.keys(levels).length > 0 || !known || typeof known !== "object") return
  levels = Object.fromEntries(Object.entries(known).filter(([, level]) => Number.isInteger(level)))
}
