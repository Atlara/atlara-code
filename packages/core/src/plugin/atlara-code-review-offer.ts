export * as AtlaraCodeReviewOfferPlugin from "./atlara-code-review-offer.js"

// ATLARA: offer Atlara Code Review where it fits. A developer who reviews a change with `/review`, or whose session
// opens a pull request with `gh pr create`, would likely want every pull request reviewed on GitHub without asking.
// When that turn finishes, a short form (shown like the credits notice) offers to add Atlara Code Review to the repo.
//
// It is an offer, not a question: it never blocks the session and closes by itself after OFFER_TIMEOUT. It is shown
// once per project, and only for a project whose git remote is on GitHub (the app is a GitHub App). "Don't show this
// again" turns it off for every project. Sub-agent sessions never show it.

import { readFile } from "node:fs/promises"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import type { Session } from "@opencode/schema/session"
import { openUrl } from "@opencode/util/open"
import { Duration, Effect, FiberMap, Option, Schema } from "effect"
import { Form } from "../form.js"
import PROMPT_REVIEW from "./command/review.txt"

/** GitHub's install page for the app: it asks which account and repositories. */
export const REVIEW_INSTALL_URL = "https://github.com/apps/atlara-code-review/installations/new"

/** Long enough to read; it never blocks the session. */
export const OFFER_TIMEOUT = Duration.seconds(90)

export const ADD = "Add Atlara Code Review"
export const NOT_NOW = "Not now"
export const NEVER = "Don't show this again"

/** What made the offer fit: a `/review` that just finished, or a pull request the session opened. */
export type Trigger = "review" | "pull-request"

/** The first line of the `/review` command's prompt, which starts the user message the command sends. */
const REVIEW_OPENING = PROMPT_REVIEW.split(/\r?\n/u).find((line) => line.trim() !== "")?.trim() ?? ""

type ContextMessage = { readonly type: string; readonly text?: string }

/** Whether the turn that just finished was a `/review`. */
export function finishedReview(messages: ReadonlyArray<ContextMessage>): boolean {
  if (REVIEW_OPENING === "" || messages.at(-1)?.type === "user") return false
  const lastUser = messages.findLast((message) => message.type === "user")
  return lastUser?.text?.trimStart().startsWith(REVIEW_OPENING) === true
}

/** Whether a finished shell command opened a GitHub pull request (`gh pr create` prints its URL). */
export function openedPullRequest(command: string, exit: number | undefined, output: string): boolean {
  if (exit !== undefined && exit !== 0) return false
  if (!/\bgh\s+pr\s+create\b/u.test(command)) return false
  return /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/u.test(output)
}

/** Whether a git config names a GitHub remote. */
export function hasGitHubRemote(config: string): boolean {
  return /^\s*url\s*=\s*(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]/imu.test(config)
}

/** The form: what Code Review does and the choices. */
export function offerForm(trigger: Trigger): {
  title: string
  description: string
  choices: ReadonlyArray<{ label: string; description: string; url?: string }>
} {
  return {
    title: "Review every pull request automatically",
    description:
      (trigger === "review"
        ? "Like this review, on every pull request, without asking. "
        : "Get this pull request and the next ones reviewed without asking. ") +
      "Atlara Code Review reviews each new pull request on GitHub and posts what it finds on the PR. " +
      "Free on public repos; private repos use your Atlara credits.",
    choices: [
      { label: ADD, description: "Opens GitHub to pick the repositories", url: REVIEW_INSTALL_URL },
      { label: NOT_NOW, description: "Not offered again for this project" },
      { label: NEVER, description: "Not offered again in any project" },
    ],
  }
}

/** The git config of a working tree, including a linked worktree, whose `.git` is a file naming its git directory. */
async function readGitConfig(directory: string): Promise<string | undefined> {
  const dotGit = path.join(directory, ".git")
  const direct = await readFile(path.join(dotGit, "config"), "utf8").catch(() => undefined)
  if (direct !== undefined) return direct
  const pointer = await readFile(dotGit, "utf8").catch(() => undefined)
  const gitdir = pointer?.match(/^gitdir:\s*(.+)$/mu)?.[1]?.trim()
  if (!gitdir) return undefined
  const resolved = path.resolve(directory, gitdir)
  // A linked worktree's git directory is <repo>/.git/worktrees/<name>; the config lives in the common directory.
  const common = await readFile(path.join(resolved, "commondir"), "utf8").catch(() => undefined)
  const configDir = common ? path.resolve(resolved, common.trim()) : resolved
  return readFile(path.join(configDir, "config"), "utf8").catch(() => undefined)
}

const ShellInput = Schema.Struct({ command: Schema.String })
const ShellOutput = Schema.Struct({ exit: Schema.optional(Schema.Number), output: Schema.String })

export const Plugin = define({
  id: "atlara.code-review-offer",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    const projectDirectory = ctx.location.project?.directory ?? ctx.location.directory
    const projectKey = `offered:${projectDirectory}`
    const NEVER_KEY = "off"
    // Sessions that opened a pull request in the turn now running; the offer waits for the turn to finish.
    const pullRequests = new Set<string>()
    // Shown in this run, so a second session does not ask while the first offer is still open.
    let shownThisRun = false
    const pending = yield* FiberMap.make<string>()

    const show = Effect.fn("AtlaraCodeReviewOffer.show")(function* (sessionID: Session.ID, trigger: Trigger) {
      const form = offerForm(trigger)
      const answered = yield* forms
        .ask({
          sessionID,
          title: form.title,
          metadata: { kind: "atlara.code-review-offer", trigger },
          fields: [
            {
              key: "choice",
              title: form.title,
              description: form.description,
              type: "string",
              options: form.choices.map((choice) => ({
                value: choice.label,
                label: choice.label,
                description: choice.description,
              })),
              custom: false,
            },
          ],
        })
        .pipe(Effect.timeoutOption(OFFER_TIMEOUT))
      if (Option.isNone(answered) || answered.value.status !== "answered") return
      const raw = answered.value.answer["choice"]
      const label = Array.isArray(raw) ? raw[0] : raw
      if (label === NEVER) yield* ctx.storage.set(NEVER_KEY, true)
      const url = form.choices.find((choice) => choice.label === label)?.url
      if (url) yield* Effect.promise(() => openUrl(url).catch(() => undefined))
    })

    yield* ctx.tool.hook("execute.after", (event) => {
      if (event.tool !== "shell" || event.status !== "completed") return Effect.void
      const input = Schema.decodeUnknownOption(ShellInput)(event.input)
      const output = Schema.decodeUnknownOption(ShellOutput)(event.result.output)
      if (Option.isNone(input) || Option.isNone(output)) return Effect.void
      if (openedPullRequest(input.value.command, output.value.exit, output.value.output)) pullRequests.add(event.sessionID)
      return Effect.void
    })

    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (event.background.length > 0) return
        const openedPR = pullRequests.delete(event.sessionID)
        const trigger: Trigger | undefined = openedPR
          ? "pull-request"
          : finishedReview(yield* ctx.session.context({ sessionID: event.sessionID }))
            ? "review"
            : undefined
        if (trigger === undefined || shownThisRun) return
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        if (session.parentID !== undefined) return
        if ((yield* ctx.storage.get(NEVER_KEY)) === true) return
        if ((yield* ctx.storage.get(projectKey)) !== undefined) return
        const config = yield* Effect.promise(() => readGitConfig(projectDirectory))
        if (config === undefined || !hasGitHubRemote(config)) return
        shownThisRun = true
        yield* ctx.storage.set(projectKey, Date.now())
        // Shown in the background: the developer can keep working while it is up.
        yield* FiberMap.run(
          pending,
          event.sessionID,
          show(event.sessionID, trigger).pipe(
            Effect.catchCause((cause) => Effect.logDebug("code review offer skipped", { cause })),
          ),
        )
      }).pipe(Effect.catchCause((cause) => Effect.logDebug("code review offer check failed", { cause }))),
    )
  }),
})
