export * as AtlaraImportPlugin from "./atlara-import.js"

// ATLARA: `/import` carries on a conversation from Claude Code or Codex in Atlara Code.
//
//   /import          lists this project's saved Claude Code and Codex conversations (newest first) to pick from
//   /import <file>   imports that conversation file (a Claude Code .jsonl or a Codex rollout .jsonl / .jsonl.zst)
//
// The picked conversation arrives as one notice in the session ("Imported from Claude Code: ..."): a condensed
// record the model reads (see atlara-import-sources.ts), then it says where the work stands and asks what next.
// Only local files are read.

import { define } from "@opencode/plugin/effect/plugin"
import { isExactRootFallback } from "@opencode/util/session-title-fallback"
import { DateTime, Effect } from "effect"
import { existsSync, statSync } from "node:fs"
import path from "node:path"
import { Form } from "../form.js"
import {
  type Conversation,
  type Found,
  codexCwd,
  findClaudeCode,
  findCodexFiles,
  firstRequest,
  importMessage,
  inProject,
  parseClaudeCode,
  parseCodex,
  readText,
  SOURCE_NAMES,
  sourceOfText,
} from "./atlara-import-sources.js"

const MAX_LISTED = 8
// Codex keeps every project in one place; only the newest files are opened to find this project's.
const CODEX_SCAN = 150
// A label only needs the start of a Claude Code file (titles can be later; a long file is not read in full).
const LABEL_BYTES = 1_000_000

const parse = (found: Found, text: string): Conversation =>
  found.source === "codex" ? parseCodex(text, found.file, found.modified) : parseClaudeCode(text, found.file, found.modified)

const ago = (modified: number, now: number) => {
  const minutes = Math.max(1, Math.round((now - modified) / 60_000))
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} days ago`
}

/** This project's saved conversations, newest first, at most MAX_LISTED. */
export function listForProject(project: string, env = process.env): Found[] {
  const claude = findClaudeCode(project, env)
  const codex: Found[] = []
  for (const found of findCodexFiles(env, CODEX_SCAN)) {
    if (codex.length >= MAX_LISTED) break
    try {
      if (inProject(codexCwd(readText(found.file)), project)) codex.push(found)
    } catch {}
  }
  return [...claude, ...codex].toSorted((a, b) => b.modified - a.modified).slice(0, MAX_LISTED)
}

export const Plugin = define({
  id: "atlara.import",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    const projectDirectory = ctx.location.project?.directory ?? ctx.location.directory

    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "import",
        description: "carry on a Claude Code or Codex conversation from this project [file]",
        execute: (input) =>
          Effect.gen(function* () {
            const argument = input.prompt.text.trim().replace(/^(["'])(.*)\1$/u, "$2")
            let picked: Found | undefined
            if (argument) {
              const file = path.resolve(projectDirectory, argument)
              if (!existsSync(file)) return yield* Effect.fail(new Error(`No file at ${file}.`))
              // The format is read from the file's content below, so a renamed file still imports right.
              picked = { source: "claude-code", file, modified: statSync(file).mtimeMs }
            } else {
              const found = yield* Effect.sync(() => listForProject(projectDirectory))
              if (found.length === 0)
                return yield* Effect.fail(
                  new Error(
                    `No Claude Code or Codex conversations found for ${projectDirectory}. Open the folder you worked in, or run /import with the path of a conversation file.`,
                  ),
                )
              const now = Date.now()
              const options = found.map((item) => {
                const label = pickerLabel(item, now)
                return { value: item.file, label, description: item.file }
              })
              const state = yield* forms.ask({
                sessionID: input.sessionID,
                title: "Import a conversation",
                metadata: { kind: "atlara.import" },
                fields: [
                  {
                    key: "file",
                    title: "Which conversation?",
                    description: "Atlara Code reads a condensed record of it and carries on from there.",
                    type: "string",
                    options,
                    custom: false,
                  },
                ],
              })
              if (state.status !== "answered") return
              const raw = state.answer["file"]
              const file = Array.isArray(raw) ? raw[0] : raw
              picked = found.find((item) => item.file === file)
              if (!picked) return
            }

            const chosen = picked
            const conversation = yield* Effect.try({
              try: () => {
                const text = readText(chosen.file)
                return parse(argument ? { ...chosen, source: sourceOfText(text, chosen.file) } : chosen, text)
              },
              catch: (cause) => new Error(`Could not read ${chosen.file}: ${String(cause)}`),
            })
            if (!conversation.entries.some((entry) => entry.kind === "user" || entry.kind === "assistant"))
              return yield* Effect.fail(new Error(`${chosen.file} has no messages to import.`))

            const title = firstRequest(conversation)
            const session = yield* ctx.session.get({ sessionID: input.sessionID })
            if (
              isExactRootFallback({ title: session.title, time: { created: DateTime.toEpochMillis(session.time.created) } })
            )
              yield* ctx.session.update({ sessionID: input.sessionID, title: title.slice(0, 60) })
            yield* ctx.session.synthetic({
              sessionID: input.sessionID,
              text: importMessage(conversation),
              description: `Imported from ${SOURCE_NAMES[conversation.source]}: ${title.slice(0, 100)}`,
              metadata: { source: "atlara.import", from: conversation.source },
              delivery: input.delivery,
            })
          }).pipe(Effect.asVoid),
      })
    })
  }),
})

/** The picker label: where it came from, how recent, and its first request. */
function pickerLabel(item: Found, now: number): string {
  let request = "(conversation)"
  try {
    const text = readText(item.file)
    const conversation = parse(item, text.length > LABEL_BYTES && item.source === "claude-code" ? text.slice(0, LABEL_BYTES) : text)
    request = firstRequest(conversation)
  } catch {}
  return `${SOURCE_NAMES[item.source]} · ${ago(item.modified, now)} · ${request}`
}
