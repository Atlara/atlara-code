export * as AtlaraPlanApprovalPlugin from "./atlara-plan-approval.js"

// ATLARA: plan -> approve -> apply. When the Plan agent finishes a reply that contains a plan,
// the app (not the model) asks the developer to apply it. Small local models forget to ask, so
// the decision is made here, deterministically, from the session state:
//   - "Apply the plan": switch to the Build agent and prompt it to implement the plan. That prompt
//     is an ordinary user message, so a single /undo rolls back everything it changed.
//   - "Keep planning", or dismissing the form: nothing happens; the developer keeps talking.
//   - A typed answer: sent to the Plan agent as the developer's next message.
// A new message from the developer interrupts the pending question (Form.ask cancels it).

import { define } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import type { Session } from "@opencode/schema/session"
import { Effect, FiberMap, Stream } from "effect"
import { Agent as Agents } from "../agent.js"
import { Form } from "../form.js"

const plan = Agent.ID.make("plan")
const build = Agent.ID.make("build")

export const APPLY = "Apply the plan"
export const KEEP = "Keep planning"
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

type ContextMessage = {
  readonly id: string
  readonly type: string
  readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}

/** The id of the Plan reply worth approving, or undefined when there is nothing to ask about. */
export function planToApprove(messages: ReadonlyArray<ContextMessage>): string | undefined {
  const last = messages.at(-1)
  if (last?.type !== "assistant") return undefined
  const text = (last.content ?? [])
    .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
    .join("\n")
  return looksLikePlan(text) ? last.id : undefined
}

export type Decision = { readonly kind: "apply" } | { readonly kind: "keep" } | { readonly kind: "reply"; readonly text: string }

/** Maps the form's answer to what happens next. */
export function decide(answer: unknown): Decision {
  const value = Array.isArray(answer) ? answer[0] : answer
  const text = typeof value === "string" ? value.trim() : ""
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

    const approve = Effect.fn("AtlaraPlanApproval.approve")(function* (sessionID: Session.ID, messageID: string) {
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
            options: [
              { value: APPLY, label: APPLY, description: "Switch to Build and implement the plan" },
              { value: KEEP, label: KEEP, description: "Stay in Plan mode; type what to change" },
            ],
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
      const session = yield* ctx.session.get({ sessionID })
      if ((yield* effectiveAgent(session.agent)) !== build) yield* ctx.session.switchAgent({ sessionID, agent: build })
      yield* ctx.session.prompt({ sessionID, text: APPLY_PROMPT })
    })

    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (event.background.length > 0) return
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        if (session.parentID !== undefined || (yield* effectiveAgent(session.agent)) !== plan) return
        const messageID = planToApprove(yield* ctx.session.context({ sessionID: event.sessionID }))
        if (messageID === undefined || asked.get(event.sessionID) === messageID) return
        asked.set(event.sessionID, messageID)
        waiting.add(event.sessionID)
        // Ask in the background: the idle hook must return while the developer decides. FiberMap.run
        // interrupts an earlier fiber under the same session key, so a newer plan replaces an
        // unanswered older question (Form.ask cancels that form on interrupt).
        yield* FiberMap.run(
          pending,
          event.sessionID,
          approve(event.sessionID, messageID).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("plan approval failed", { sessionID: event.sessionID, cause }),
            ),
            // Also covers an interrupt before the form opened.
            Effect.ensuring(Effect.sync(() => waiting.delete(event.sessionID))),
          ),
        )
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("plan approval check failed", { sessionID: event.sessionID, cause })),
      ),
    )

    // A new message from the developer supersedes the pending question.
    yield* ctx.event.subscribe({ types: ["session.execution.started", "session.deleted"] }).pipe(
      Stream.runForEach((event) => {
        const sessionID = event.data.sessionID
        if (event.type === "session.deleted") asked.delete(sessionID)
        if (!waiting.has(sessionID)) return Effect.void
        waiting.delete(sessionID)
        return FiberMap.remove(pending, sessionID)
      }),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
