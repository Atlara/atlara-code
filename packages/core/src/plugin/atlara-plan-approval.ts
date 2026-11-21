export * as AtlaraPlanApprovalPlugin from "./atlara-plan-approval.js"

// ATLARA: plan -> approve -> apply. When the Plan agent finishes a reply that contains a plan,
// the app (not the model) asks the developer to apply it. Small local models forget to ask, so
// the decision is made here, deterministically, from the session state:
//   - "Apply the plan": switch to the Build agent and prompt it to implement the plan. That prompt
//     is an ordinary user message, so a single /undo rolls back everything it changed.
//   - "Keep planning", or dismissing the form: nothing happens; the developer keeps talking.
//   - A typed answer: sent to the Plan agent as the developer's next message.
// A new message from the developer interrupts the pending question (Form.ask cancels it).
//
// Challenge mode (atlara-challenge.ts) runs first when its rules say so: a per-turn note asks the
// agent for one grounded question about the plan's riskiest part; the approval form follows on the
// next idle, with an extra "stop challenging me here" option.

import { readFile } from "node:fs/promises"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import type { Session } from "@opencode/schema/session"
import { Effect, FiberMap, Stream } from "effect"
import { Agent as Agents } from "../agent.js"
import { Form } from "../form.js"
import { AtlaraChallenge as Challenge } from "./atlara-challenge.js"

const plan = Agent.ID.make("plan")
const build = Agent.ID.make("build")

export const APPLY = "Apply the plan"
export const KEEP = "Keep planning"
export const APPLY_AND_STOP = "Apply, and stop challenging me here"
export const CHALLENGE_SOURCE = "atlara.challenge"
export const APPLY_PROMPT =
  "The plan above is approved. Implement it now, step by step, and keep to the plan. " +
  "When you finish, list the files you changed."

/** Plan replies shorter than this are treated as conversation, not a plan to approve. */
export const MIN_PLAN_CHARACTERS = 80
/** A plan is a list of steps: at least this many numbered or bulleted lines. */
export const MIN_PLAN_STEPS = 2

const STEP_LINE = /^\s*(?:\d+[.)]|[-*•]|\[[ x]\])\s+\S/u

/** Whether a reply reads as a plan (a list of steps), not an explanation or a question. */
export function looksLikePlan(text: string): boolean {
  if (text.trim().length < MIN_PLAN_CHARACTERS) return false
  return text.split(/\r?\n/u).filter((line) => STEP_LINE.test(line)).length >= MIN_PLAN_STEPS
}

// Words that ask for a change. A request containing one is a change request even when phrased as a
// question ("can you fix the counter?"). After an article or possessive, with at most one word
// between, it is a noun ("the build", "the proposed fix").
const CHANGE =
  /(?<!\b(?:the|a|an|this|that|these|those|our|my|your|its|their)\s+(?:[a-z-]+\s+)?)\b(add|fix|change|implement|refactor|update|remove|delete|rename|create|write|build|make|migrate|move|replace|convert|upgrade|install|introduce|optimi[sz]e|improve|rewrite|edit|modify|port|patch|bump|wire|clean ?up|set ?up|apply|do it|go ahead)\b/iu
// Openings and phrases that ask for an answer, not a change.
const ASKING =
  /^(what|why|how|where|when|which|who|whose|is|are|was|were|does|do|did|can|could|should|would|will|explain|describe|summari[sz]e|tell me|show me|walk me through|help me understand|list|read|review|check|compare)\b|\b(tell me|explain|your understanding|what do you think|walk me through|help me understand)\b/iu

/**
 * Whether the developer asked a question rather than for a change ("read CLAUDE.md and tell me your
 * understanding", "why is the count wrong?"). Its answer is never offered as a plan to apply, even
 * when written as a list. Anything with a change word stays a change request.
 */
export function isQuestion(request: string): boolean {
  const text = request.trim()
  if (text === "" || CHANGE.test(text)) return false
  return text.endsWith("?") || ASKING.test(text)
}

type ContextMessage = {
  readonly id: string
  readonly type: string
  readonly text?: string
  readonly metadata?: { readonly [key: string]: unknown }
  readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}

const assistantText = (message: ContextMessage | undefined) =>
  (message?.content ?? [])
    .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
    .join("\n")

/** The id of the Plan reply worth approving, or undefined when there is nothing to ask about. */
export function planToApprove(messages: ReadonlyArray<ContextMessage>): string | undefined {
  if (messages.at(-1)?.type === "user") return undefined
  // The latest plan since the developer last spoke, not only the very last reply: OpenCode can add
  // its Plan mode note just after the first request, and the model then replies to that note too.
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type === "user") return undefined
    if (message.type === "assistant" && looksLikePlan(assistantText(message))) return message.id
  }
  return undefined
}

/** The plan's text and the developer request that led to it. */
export function planAndRequest(messages: ReadonlyArray<ContextMessage>, planID: string) {
  const index = messages.findIndex((message) => message.id === planID)
  const request = messages
    .slice(0, index === -1 ? messages.length : index)
    .findLast((message) => message.type === "user")
  return { plan: assistantText(messages[index]), request: request?.text ?? "" }
}

/** Whether the developer wrote anything after the challenge note for this plan. */
export function developerSpokeAfterChallenge(messages: ReadonlyArray<ContextMessage>, planID: string): boolean {
  const note = messages.findLastIndex(
    (message) => message.metadata?.source === CHALLENGE_SOURCE && message.metadata?.planID === planID,
  )
  return note !== -1 && messages.slice(note + 1).some((message) => message.type === "user")
}

export type Decision =
  | { readonly kind: "apply"; readonly stopChallenging?: boolean }
  | { readonly kind: "keep" }
  | { readonly kind: "reply"; readonly text: string }

/** Maps the form's answer to what happens next. */
export function decide(answer: unknown): Decision {
  const value = Array.isArray(answer) ? answer[0] : answer
  const text = typeof value === "string" ? value.trim() : ""
  if (text === APPLY_AND_STOP) return { kind: "apply", stopChallenging: true }
  if (text === APPLY) return { kind: "apply" }
  if (text === "" || text === KEEP) return { kind: "keep" }
  return { kind: "reply", text }
}

export const Plugin = define({
  id: "atlara.plan-approval",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    const agents = yield* Agents.Service
    // A session without an explicit agent runs the configured default (`default_agent`).
    const effectiveAgent = (agent: Agent.ID | undefined) => agents.select(agent).pipe(Effect.map((item) => item.id))
    // The last plan offered per session (bounded by live sessions; dropped on delete).
    const asked = new Map<string, string>()
    const pending = yield* FiberMap.make<string>()
    // Sessions whose approval form is still waiting for an answer. Only those are interrupted by a
    // new message; once answered, the plugin's own Apply prompt must not cancel itself. Marked
    // before the fiber is scheduled, so a message arriving before the form opens still cancels it.
    const waiting = new Set<string>()
    // Challenge mode: the plan a challenge is running for, and how many were asked, per session.
    const challenging = new Map<string, string>()
    const challenges = new Map<string, number>()

    const projectDirectory = ctx.location.project?.directory ?? ctx.location.directory
    const optOutKey = `atlara.challenge.off:${projectDirectory}`
    // A missing or malformed file means "no repo setting".
    const repoLevel = Effect.tryPromise(() =>
      readFile(path.join(projectDirectory, ".atlara", "config.json"), "utf8"),
    ).pipe(
      Effect.map((text): unknown => JSON.parse(text)?.challenge),
      Effect.orElseSucceed((): unknown => undefined),
    )
    const level = Effect.fn("AtlaraPlanApproval.level")(function* () {
      const optedOut = (yield* ctx.storage.get(optOutKey)) === true
      return Challenge.resolveLevel({ optedOut, repo: yield* repoLevel, app: process.env.ATLARA_CHALLENGE })
    })

    const approve = Effect.fn("AtlaraPlanApproval.approve")(function* (
      sessionID: Session.ID,
      messageID: string,
      afterChallenge: boolean,
    ) {
      const options = [
        { value: APPLY, label: APPLY, description: "Switch to Build and implement the plan" },
        ...(afterChallenge
          ? [{ value: APPLY_AND_STOP, label: APPLY_AND_STOP, description: "Apply, and no more checks in this project" }]
          : []),
        { value: KEEP, label: KEEP, description: "Stay in Plan mode; type what to change" },
      ]
      const state = yield* Effect.ensuring(
        forms.ask({
          sessionID,
          title: "Plan ready",
          metadata: { kind: "atlara.plan-approval", messageID },
          fields: [
            {
              key: "choice",
              title: "Apply this plan?",
              description: "Applying lets the agent edit files. You can roll back everything it changes with /undo.",
              type: "string",
              options,
              custom: true,
            },
          ],
        }),
        Effect.sync(() => waiting.delete(sessionID)),
      )
      if (state.status !== "answered") return
      // Already cleared by the ensuring above; explicit so the prompts below can never cancel this fiber.
      waiting.delete(sessionID)
      const decision = decide(state.answer["choice"])
      if (decision.kind === "keep") return
      if (decision.kind === "reply") return yield* ctx.session.prompt({ sessionID, text: decision.text })
      // Stays on this device: only the developer's own choice, never an answer or a score.
      if (decision.stopChallenging) yield* ctx.storage.set(optOutKey, true)
      const session = yield* ctx.session.get({ sessionID })
      if ((yield* effectiveAgent(session.agent)) !== build) yield* ctx.session.switchAgent({ sessionID, agent: build })
      yield* ctx.session.prompt({ sessionID, text: APPLY_PROMPT })
    })

    const offer = (sessionID: Session.ID, messageID: string, afterChallenge: boolean) => {
      waiting.add(sessionID)
      // Ask in the background: the caller must return while the developer decides. FiberMap.run
      // interrupts an earlier fiber under the same session key, so a newer plan replaces an
      // unanswered older question (Form.ask cancels that form on interrupt).
      return FiberMap.run(
        pending,
        sessionID,
        approve(sessionID, messageID, afterChallenge).pipe(
          Effect.catchCause((cause) => Effect.logWarning("plan approval failed", { sessionID, cause })),
          // Also covers an interrupt before the form opened.
          Effect.ensuring(Effect.sync(() => waiting.delete(sessionID))),
        ),
      ).pipe(Effect.asVoid)
    }

    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (event.background.length > 0) return
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        if (session.parentID !== undefined || (yield* effectiveAgent(session.agent)) !== plan) return
        const messages = yield* ctx.session.context({ sessionID: event.sessionID })

        // A challenge just finished: offer the plan it was about, unless the developer took over.
        const challenged = challenging.get(event.sessionID)
        challenging.delete(event.sessionID)
        const afterChallenge = challenged !== undefined && !developerSpokeAfterChallenge(messages, challenged)
        const messageID = afterChallenge ? challenged : planToApprove(messages)
        if (messageID === undefined) return
        if (!afterChallenge) {
          if (asked.get(event.sessionID) === messageID) return
          asked.set(event.sessionID, messageID)
          const { plan: planText, request } = planAndRequest(messages, messageID)
          // An answer to a question is not a plan to apply, however it is laid out.
          if (isQuestion(request)) return
          const askedInSession = challenges.get(event.sessionID) ?? 0
          if (Challenge.shouldChallenge({ level: yield* level(), plan: planText, request, askedInSession })) {
            challenges.set(event.sessionID, askedInSession + 1)
            challenging.set(event.sessionID, messageID)
            // A per-turn note after the standing prompt; the agent asks through the question tool.
            yield* ctx.session.synthetic({
              sessionID: event.sessionID,
              text: Challenge.NOTE,
              description: Challenge.NOTE_DESCRIPTION,
              metadata: { source: CHALLENGE_SOURCE, planID: messageID },
            })
            return
          }
        }
        yield* offer(event.sessionID, messageID, afterChallenge)
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("plan approval check failed", { sessionID: event.sessionID, cause }),
        ),
      ),
    )

    // A new message from the developer supersedes the pending question.
    yield* ctx.event
      .subscribe({
        types: [
          "session.execution.started",
          "session.execution.succeeded",
          "session.execution.failed",
          "session.execution.interrupted",
          "session.deleted",
        ],
      })
      .pipe(
        Stream.runForEach((event) => {
          const sessionID = event.data.sessionID
          if (
            event.type === "session.execution.succeeded" ||
            event.type === "session.execution.failed" ||
            event.type === "session.execution.interrupted"
          ) {
            // A challenge still open when the turn ends was cut short: dismissing its question stops
            // the turn without the idle check (so does Esc, or a failed model call). Still offer the
            // plan it was about, with "stop challenging me here". A finished challenge was already
            // taken by the idle check. Not after an interrupt by a new message or a shutdown.
            const challenged = challenging.get(sessionID)
            if (challenged === undefined) return Effect.void
            if (event.type === "session.execution.interrupted" && event.data.reason !== "user") return Effect.void
            challenging.delete(sessionID)
            return offer(sessionID, challenged, true).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("plan approval after a cut-short challenge failed", { sessionID, cause }),
              ),
            )
          }
          if (event.type === "session.deleted") {
            asked.delete(sessionID)
            challenging.delete(sessionID)
            challenges.delete(sessionID)
            waiting.delete(sessionID)
            // Whatever this session's approval fiber is doing, it has nothing left to act on.
            return FiberMap.remove(pending, sessionID)
          }
          if (!waiting.has(sessionID)) return Effect.void
          waiting.delete(sessionID)
          return FiberMap.remove(pending, sessionID)
        }),
        Effect.forkScoped({ startImmediately: true }),
      )
  }),
})
