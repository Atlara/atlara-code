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
// The same one-click offer appears when a Plan reply tells the developer to switch to Build ("I'm in
// Plan mode... switch me to a build agent and I'll make the edits"), even if it is not laid out as
// steps or answers a question: the agent said what it would do, so the developer should not have to
// switch by hand and type the request again.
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
export const SWITCH = "Switch to Build and start"
export const SWITCH_PROMPT =
  "Switched to Build mode. Go ahead with the work you proposed above, using any answers I gave to your questions. " +
  "When you finish, list the files you changed."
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

// "switch to Build mode", "switch me to a build/implement agent", "switch me to a normal agent (or tell
// me to proceed)", "exit Plan mode": the reply says the work needs Build. Within one sentence, and
// "to ... <kind of> agent/mode" so a plan step such as "change the webpack build mode to production"
// does not count.
const SWITCH_TO_BUILD =
  /\b(?:switch|swap|change|move|toggle|flip|go)\b[^.!?\n]{0,40}?\bto\s+(?:an?\s+|the\s+)?(?:build|implement(?:ation)?|normal|regular|edit(?:ing)?|coding)(?:\s*\/\s*(?:build|implement(?:ation)?))?\s+(?:mode|agent)\b|\b(?:exit|leave|turn off|get out of)\s+(?:the\s+)?plan\s+mode\b/iu

/** Whether a Plan reply tells the developer to switch to Build before it can do the work. */
export function asksToSwitch(text: string): boolean {
  return SWITCH_TO_BUILD.test(text)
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

// A file path as plans write them: a name with an extension, optionally inside folders ("src/a.ts").
const FILE = /(?<![\w/.-])(?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[a-z][a-z0-9]{1,5}\b/giu
const STEP = /^\s*(?:\d+[.)]|[-*•]|\[[ x]\])\s+(.*\S)/u

/** What a plan touches, worked out from its own text (no model call): shown in the Apply prompt. */
export function summarizePlan(plan: string) {
  const lines = plan.split(/\r?\n/u)
  const steps = lines.flatMap((line) => {
    const match = STEP.exec(line)
    return match ? [match[1]] : []
  })
  const files = [...new Set(plan.match(FILE) ?? [])].filter(
    (file) =>
      !/^\d/u.test(file) &&
      !/^https?:/iu.test(file) &&
      // Library names written like files ("Node.js", "Vue.js") are not paths.
      !/^[A-Z][\w-]*\.js$/u.test(file),
  )
  const risks = Challenge.riskAreas(plan)
  const riskiestStep = steps.find((step) => Challenge.riskAreas(step).length > 0)
  return { steps: steps.length, files, risks, riskiestStep }
}

const MAX_FILES_SHOWN = 3
const MAX_STEP_CHARS = 90

/** The Apply prompt's description: steps, files, risk areas, the riskiest step, and how to undo. */
export function describePlan(plan: string): string {
  const summary = summarizePlan(plan)
  const parts: string[] = []
  if (summary.steps > 0) parts.push(`${summary.steps} step${summary.steps === 1 ? "" : "s"}`)
  if (summary.files.length > 0) {
    const shown = summary.files.slice(0, MAX_FILES_SHOWN).join(", ")
    const more = summary.files.length - MAX_FILES_SHOWN
    parts.push(`changes ${shown}${more > 0 ? ` and ${more} more` : ""}`)
  }
  if (summary.risks.length > 0) parts.push(`touches ${summary.risks.join(", ")}`)
  const lines = parts.length > 0 ? [`${parts.join(" · ")}.`] : []
  if (summary.riskiestStep) {
    const step =
      summary.riskiestStep.length > MAX_STEP_CHARS
        ? `${summary.riskiestStep.slice(0, MAX_STEP_CHARS - 1).trimEnd()}…`
        : summary.riskiestStep
    lines.push(`Read this step carefully: "${step}"`)
  }
  lines.push("Applying lets the agent edit files. You can roll back everything it changes with /undo.")
  return lines.join("\n")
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

/**
 * The Plan reply to offer, or undefined when there is nothing to ask about. `switchRequested`: the
 * reply itself says to switch to Build, so it is offered even after a question.
 */
export function replyToOffer(
  messages: ReadonlyArray<ContextMessage>,
): { readonly messageID: string; readonly switchRequested: boolean } | undefined {
  if (messages.at(-1)?.type === "user") return undefined
  // The latest plan since the developer last spoke, not only the very last reply: OpenCode can add
  // its Plan mode note just after the first request, and the model then replies to that note too.
  // The same holds when the agent asked questions after proposing the work: the proposal counts.
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type === "user") return undefined
    if (message.type !== "assistant") continue
    const text = assistantText(message)
    const switchRequested = asksToSwitch(text)
    if (switchRequested || looksLikePlan(text)) return { messageID: message.id, switchRequested }
  }
  return undefined
}

/** The id of the Plan reply worth approving, or undefined when there is nothing to ask about. */
export function planToApprove(messages: ReadonlyArray<ContextMessage>): string | undefined {
  return replyToOffer(messages)?.messageID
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
  | { readonly kind: "apply"; readonly stopChallenging?: boolean; readonly switchOnly?: boolean }
  | { readonly kind: "keep" }
  | { readonly kind: "reply"; readonly text: string }

/** Maps the form's answer to what happens next. */
export function decide(answer: unknown): Decision {
  const value = Array.isArray(answer) ? answer[0] : answer
  const text = typeof value === "string" ? value.trim() : ""
  if (text === APPLY_AND_STOP) return { kind: "apply", stopChallenging: true }
  if (text === APPLY) return { kind: "apply" }
  if (text === SWITCH) return { kind: "apply", switchOnly: true }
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
    // Plans approved in a row without reading them (Challenge.rubberStamped), per project, on this device only.
    const streakKey = `atlara.challenge.rubber-stamps:${projectDirectory}`
    const rubberStamps = ctx.storage.get(streakKey).pipe(
      Effect.map((value) => (typeof value === "number" && value > 0 ? value : 0)),
      Effect.orElseSucceed(() => 0),
    )
    const setRubberStamps = (value: number) =>
      ctx.storage.set(streakKey, value).pipe(Effect.catchCause(() => Effect.void))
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
      const planText = planAndRequest(yield* ctx.session.context({ sessionID }), messageID).plan
      // A reply that asks to switch but is not a list of steps gets the plain Plan-mode question.
      const switchOnly = !afterChallenge && !looksLikePlan(planText)
      const options = switchOnly
        ? [
            { value: SWITCH, label: SWITCH, description: "Switch to Build and do what the agent proposed" },
            { value: KEEP, label: KEEP, description: "Stay in Plan mode; type what to change" },
          ]
        : [
            { value: APPLY, label: APPLY, description: "Switch to Build and implement the plan" },
            ...(afterChallenge
              ? [
                  {
                    value: APPLY_AND_STOP,
                    label: APPLY_AND_STOP,
                    description: "Apply, and no more checks in this project",
                  },
                ]
              : []),
            { value: KEEP, label: KEEP, description: "Stay in Plan mode; type what to change" },
          ]
      const shownAt = Date.now()
      const state = yield* Effect.ensuring(
        forms.ask({
          sessionID,
          title: switchOnly ? "Plan mode" : "Plan ready",
          metadata: { kind: "atlara.plan-approval", messageID },
          fields: [
            {
              key: "choice",
              title: switchOnly ? "This chat is in Plan mode. Switch to Build and start?" : "Apply this plan?",
              description: switchOnly
                ? "Build lets the agent edit files. You can roll back everything it changes with /undo."
                : describePlan(planText),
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
      // Engaging with the plan (a typed change, a challenge answered, time taken to read) ends a streak of
      // approvals made without reading; approving faster than a skim adds to it.
      if (decision.kind === "reply") {
        yield* setRubberStamps(0)
        return yield* ctx.session.prompt({ sessionID, text: decision.text })
      }
      // Only a plan can be approved without reading it; a plain switch leaves the streak alone.
      if (!decision.switchOnly) {
        const unread = !afterChallenge && Challenge.rubberStamped(planText, (Date.now() - shownAt) / 1000)
        yield* setRubberStamps(unread ? (yield* rubberStamps) + 1 : 0)
      }
      // Stays on this device: only the developer's own choice, never an answer or a score.
      if (decision.stopChallenging) yield* ctx.storage.set(optOutKey, true)
      const session = yield* ctx.session.get({ sessionID })
      if ((yield* effectiveAgent(session.agent)) !== build) yield* ctx.session.switchAgent({ sessionID, agent: build })
      yield* ctx.session.prompt({ sessionID, text: decision.switchOnly ? SWITCH_PROMPT : APPLY_PROMPT })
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
        const offered = afterChallenge ? undefined : replyToOffer(messages)
        const messageID = afterChallenge ? challenged : offered?.messageID
        if (messageID === undefined) return
        if (!afterChallenge) {
          if (asked.get(event.sessionID) === messageID) return
          asked.set(event.sessionID, messageID)
          const { plan: planText, request } = planAndRequest(messages, messageID)
          // An answer to a question is not a plan to apply, however it is laid out, unless the
          // agent itself says the work needs Build.
          if (isQuestion(request) && !offered?.switchRequested) return
          const askedInSession = challenges.get(event.sessionID) ?? 0
          if (
            looksLikePlan(planText) &&
            Challenge.shouldChallenge({
              level: yield* level(),
              plan: planText,
              request,
              askedInSession,
              rubberStamps: yield* rubberStamps,
            })
          ) {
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
