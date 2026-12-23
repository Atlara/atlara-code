export * as AtlaraCursorRulesPlugin from "./atlara-cursor-rules.js"

// ATLARA: read Cursor's project rules, so a developer switching from Cursor sets up nothing.
//   - `.cursorrules` (legacy, one file at the project root): always applied, in full.
//   - `.cursor/rules/**/*.mdc`: frontmatter decides.
//       alwaysApply: true        -> included in full
//       globs (auto-attached)    -> listed; the agent reads it when working on matching files
//       description only         -> listed; the agent reads it when relevant ("agent requested")
//       none of these (manual)   -> listed; read only when the developer names it
// Only the always-applied rules are inlined; the rest are a short index, which keeps the
// standing prompt small for local models.
//   - Nested `.cursor/rules` folders (e.g. `packages/web/.cursor/rules/`), as Cursor reads them: their
//     rules are scoped to that folder, so they are never inlined; they are listed with their folder,
//     and their globs are made relative to the project root.
//   - The nested search is bounded: never in a home folder, a folder above it or a whole drive (a session opened
//     there would crawl everything under it: 0.1.11 froze for minutes in a home folder), at most
//     `NESTED_MAX_DEPTH` folders deep, at most `NESTED_BUDGET_MS`, and in the background, so it never holds up the
//     session: the root's rules are there at once and nested ones join when found.

import { define } from "@opencode/plugin/effect/plugin"
import { FSUtil } from "@opencode/util/fs-util"
import { readdir } from "fs/promises"
import os from "os"
import path from "path"
import { Effect, PubSub, Stream } from "effect"
import { Watcher } from "../filesystem/watcher.js"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Location } from "../location.js"

export type Rule = {
  /** Path relative to the project root, with `/` separators. */
  readonly path: string
  /** Folder the rule applies to, relative to the project root; "" for the root's own `.cursor/rules`. */
  readonly scope?: string
  readonly description?: string
  readonly globs: ReadonlyArray<string>
  readonly alwaysApply: boolean
  readonly body: string
}

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/u, "$2").trim()

/** Parses an `.mdc` rule: an optional `---` frontmatter block, then the rule text. */
export function parseMdc(rulePath: string, text: string): Rule {
  const normalized = text.replace(/^﻿/u, "").replace(/\r\n/gu, "\n")
  // Frontmatter may be empty, and the file may end right after the closing `---`.
  const match = /^---\n(?:([\s\S]*?)\n)?---(?:\n([\s\S]*))?$/u.exec(normalized)
  const front = match?.[1] ?? ""
  const body = (match ? (match[2] ?? "") : normalized).trim()
  const fields = new Map<string, string>()
  const lists = new Map<string, string[]>()
  let listKey: string | undefined
  for (const line of front.split("\n")) {
    const item = /^\s+-\s+(.*)$/u.exec(line)
    if (item && listKey) {
      lists.set(listKey, [...(lists.get(listKey) ?? []), unquote(item[1])])
      continue
    }
    const pair = /^([A-Za-z]+):\s*(.*)$/u.exec(line)
    if (!pair) continue
    listKey = pair[2].trim() === "" ? pair[1] : undefined
    fields.set(pair[1], pair[2])
  }
  // A quoted whole value (`globs: "a, b"`) is one comma-separated list.
  const rawGlobs = unquote(fields.get("globs") ?? "")
  const inlineGlobs = rawGlobs.startsWith("[")
    ? rawGlobs.slice(1, -1).split(",")
    : rawGlobs === ""
      ? []
      : rawGlobs.split(",")
  const globs = [...inlineGlobs.map(unquote), ...(lists.get("globs") ?? [])].filter((glob) => glob !== "")
  const description = unquote(fields.get("description") ?? "")
  return {
    path: rulePath,
    ...(scopeOf(rulePath) ? { scope: scopeOf(rulePath) } : {}),
    ...(description ? { description } : {}),
    globs,
    alwaysApply: unquote(fields.get("alwaysApply") ?? "").toLowerCase() === "true",
    body,
  }
}

/** The folder a rule file belongs to: the part of its path before `.cursor/rules/` ("" at the root). */
export function scopeOf(rulePath: string): string {
  const index = rulePath.lastIndexOf(".cursor/rules/")
  return index <= 0 ? "" : rulePath.slice(0, index).replace(/\/$/u, "")
}

/** A glob from a nested rule, made relative to the project root. */
const scopedGlob = (scope: string, glob: string) => {
  if (scope === "") return glob
  return `${scope}/${glob.replace(/^\.?\//u, "")}`
}

/** How deep a nested `.cursor/rules` folder may sit below the project root (the rule files may sit a little deeper). */
export const NESTED_MAX_DEPTH = 8
/** The nested search stops after this long and keeps the rules found so far. */
export const NESTED_BUDGET_MS = 3_000

/**
 * Whether to look for nested `.cursor/rules` folders under `root`: not in the home folder or any folder above it
 * (`C:\\Users`, a drive), where a project-wide search would crawl everything the person has.
 */
export function searchNested(root: string, home: string | undefined): boolean {
  const at = path.resolve(root)
  if (path.parse(at).root === at) return false // a whole drive, or "/"
  if (!home) return true
  const fromRoot = path.relative(at, path.resolve(home))
  // "" = the home folder itself; a path that does not climb out = home sits inside root.
  return fromRoot.startsWith("..") || path.isAbsolute(fromRoot)
}

/** Folders read at once; the event loop gets a turn after each batch. */
const NESTED_BATCH = 16
const NESTED_SKIP = new Set(FSUtil.ignoredDirectories)

/**
 * The `.mdc` files of nested `.cursor/rules` folders under `root`, nearest folders first; the root's own are left out.
 * Walks folder by folder instead of using a glob: on a folder holding many repositories the glob kept the event loop
 * busy for over 11 s, so its own 3 s limit could not fire and the desktop app replaced the server as unresponsive.
 * Links are not followed, so rules cannot come from outside the project. The time limit also ends the wait for a folder
 * that does not answer, such as one on a stalled network drive.
 */
export async function findNested(root: string, options: { readonly budgetMs: number; readonly signal?: AbortSignal }) {
  const deadline = performance.now() + options.budgetMs
  const found: string[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<void>((resolve) => (timer = setTimeout(resolve, options.budgetMs)))
  const stopped = () => options.signal?.aborted || performance.now() >= deadline
  await Promise.race([walkNested(root, found, stopped), expired]).finally(() => clearTimeout(timer))
  // A copy: a folder still being read when time ran out may add to `found` later.
  return [...found]
}

async function walkNested(root: string, found: string[], stopped: () => boolean | undefined) {
  // "cursor" is a `.cursor` folder, where only `rules` matters; "rules" is that folder and everything in it.
  let level: { directory: string; kind: "folder" | "cursor" | "rules" }[] = [{ directory: root, kind: "folder" }]
  for (let depth = 0; level.length > 0; depth++) {
    const next: typeof level = []
    for (let index = 0; index < level.length; index += NESTED_BATCH) {
      if (stopped()) return
      await Promise.all(
        level.slice(index, index + NESTED_BATCH).map(async (item) => {
          for (const entry of await readdir(item.directory, { withFileTypes: true }).catch(() => [])) {
            const target = path.join(item.directory, entry.name)
            if (item.kind === "rules" && entry.isFile() && entry.name.endsWith(".mdc")) found.push(target)
            // False for a link, also one to a folder.
            if (!entry.isDirectory() || NESTED_SKIP.has(entry.name)) continue
            if (item.kind === "folder" && entry.name === ".cursor") {
              if (depth > 0) next.push({ directory: target, kind: "cursor" })
              continue
            }
            if (item.kind === "folder") {
              if (depth < NESTED_MAX_DEPTH) next.push({ directory: target, kind: "folder" })
              continue
            }
            // Two more levels, for `.cursor` and `rules` in the deepest folder.
            if (depth < NESTED_MAX_DEPTH + 2 && (item.kind === "rules" || entry.name === "rules"))
              next.push({ directory: target, kind: "rules" })
          }
        }),
      )
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    level = next
  }
}

/** The instruction text for a project's Cursor rules, or undefined when there are none. */
export function renderRules(rules: ReadonlyArray<Rule>): string | undefined {
  const sorted = rules.toSorted((a, b) => a.path.localeCompare(b.path))
  // Only the root's always-apply rules go in the standing prompt; a nested folder's rules matter only there.
  const always = sorted.filter((rule) => rule.alwaysApply && rule.body !== "" && !rule.scope)
  const indexed = sorted.filter((rule) => !rule.alwaysApply || (rule.scope && rule.body !== ""))
  if (always.length === 0 && indexed.length === 0) return undefined
  const sections: string[] = []
  for (const rule of always) sections.push(`Cursor rule ${rule.path} (always applies):\n${rule.body}`)
  if (indexed.length > 0) {
    const lines = indexed.map((rule) => {
      const scope = rule.scope ?? ""
      const when =
        rule.globs.length > 0
          ? `applies when working on files matching ${rule.globs.map((glob) => scopedGlob(scope, glob)).join(", ")}`
          : scope !== "" && rule.alwaysApply
            ? `applies to all work in ${scope}/`
            : scope !== ""
              ? rule.description
                ? `read it when it is relevant to work in ${scope}/`
                : `read it only when the developer mentions it, for work in ${scope}/`
              : rule.description
            ? "read it when it is relevant to the task"
            : "read it only when the developer mentions it"
      return `- ${rule.path}${rule.description ? `: ${rule.description}` : ""} (${when})`
    })
    sections.push(
      [
        "More Cursor rules in this project. They are not loaded yet: use the read tool to open one when its condition applies.",
        ...lines,
      ].join("\n"),
    )
  }
  return sections.join("\n\n")
}

export const Plugin = define({
  id: "atlara.cursor-rules",
  effect: Effect.fn(function* () {
    const discovery = yield* InstructionDiscovery.Service
    if (!discovery.project) return
    const fs = yield* FSUtil.Service
    const location = yield* Location.Service
    const watcher = yield* Watcher.Service
    const root = yield* fs.resolve(location.project.directory)
    const legacyPath = path.join(root, ".cursorrules")
    const rulesDirectory = path.join(root, ".cursor", "rules")
    const loaded: { files: InstructionDiscovery.File[]; rootRules: Rule[]; nestedRules: Rule[] } = {
      files: [],
      rootRules: [],
      nestedRules: [],
    }

    const readText = (file: string) => fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined))

    const refresh = Effect.fn("AtlaraCursorRules.refresh")(function* () {
      const files: InstructionDiscovery.File[] = []
      const legacy = (yield* fs.isFile(legacyPath)) ? yield* readText(legacyPath) : undefined
      if (legacy?.trim()) files.push(new InstructionDiscovery.File({ path: legacyPath, content: legacy.trim() }))
      if (yield* fs.isDir(rulesDirectory)) {
        const found = yield* fs
          .scan("**/*.mdc", { cwd: rulesDirectory, absolute: true, include: "file", dot: true })
          .pipe(Effect.orElseSucceed(() => [] as string[]))
        const rules: Rule[] = []
        for (const file of found.toSorted()) {
          const text = yield* readText(file)
          if (text === undefined) continue
          rules.push(parseMdc(path.relative(root, file).split(path.sep).join("/"), text))
        }
        loaded.rootRules = rules
      } else loaded.rootRules = []
      loaded.files = compose(files)
    })

    const compose = (files: InstructionDiscovery.File[]) => {
      const content = renderRules([...loaded.rootRules, ...loaded.nestedRules])
      return content ? [...files, new InstructionDiscovery.File({ path: rulesDirectory, content })] : files
    }

    // Nested `.cursor/rules` folders, skipping dependency and build folders; bounded (see the top of this file).
    const scanNested = Effect.fn("AtlaraCursorRules.scanNested")(function* () {
      if (!searchNested(root, os.homedir())) return false
      const nested = yield* Effect.promise((signal) => findNested(root, { budgetMs: NESTED_BUDGET_MS, signal }))
      const nestedRules: Rule[] = []
      for (const file of nested.toSorted()) {
        const text = yield* readText(file)
        if (text === undefined) continue
        nestedRules.push(parseMdc(path.relative(root, file).split(path.sep).join("/"), text))
      }
      if (nestedRules.length === 0 && loaded.nestedRules.length === 0) return false
      loaded.nestedRules = nestedRules
      loaded.files = compose(loaded.files.filter((file) => file.path !== rulesDirectory))
      return true
    })

    // Editors save in bursts; settle, then rescan once and let discovery re-render.
    const changes = yield* PubSub.sliding<string>(1)
    const publish = (update: Watcher.Update) => PubSub.publish(changes, update.path).pipe(Effect.asVoid)
    for (const target of [
      { path: legacyPath, type: "file" as const },
      { path: rulesDirectory, type: "directory" as const },
    ]) {
      const updates = yield* watcher.subscribe(target).pipe(Effect.orElseSucceed(() => undefined))
      if (updates) yield* updates.pipe(Stream.runForEach(publish), Effect.forkScoped({ startImmediately: true }))
    }
    const subscription = yield* PubSub.subscribe(changes)
    yield* Stream.fromSubscription(subscription).pipe(
      Stream.debounce("100 millis"),
      Stream.runForEach(() => refresh().pipe(Effect.andThen(discovery.reload()))),
      Effect.forkScoped({ startImmediately: true }),
    )

    yield* refresh()
    yield* discovery.transform((editor) => {
      for (const file of loaded.files) editor.add(file)
    })
    // Nested folders are searched once, in the background; found rules re-render the instructions.
    yield* scanNested().pipe(
      Effect.flatMap((changed) => (changed ? discovery.reload() : Effect.void)),
      Effect.catchCause((cause) => Effect.logDebug("nested Cursor rules search skipped", { cause })),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
