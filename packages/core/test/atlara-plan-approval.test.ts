// ATLARA: plan -> approve -> apply decisions.
import { expect, test } from "bun:test"
import { AtlaraPlanApprovalPlugin as Approval } from "@opencode/core/plugin/atlara-plan-approval"

const assistant = (id: string, text: string) => ({ id, type: "assistant", content: [{ type: "text", text }] })
const plan =
  "Plan:\n1. Change remaining() to count items that are not done.\n2. Add a test for an empty list and a mixed list."
const explanation =
  "remaining() filters the list with t.done, so it returns how many items are finished rather than how many are left. " +
  "That is why the counter goes up when you tick an item."

test("only a list of steps counts as a plan", () => {
  expect(Approval.looksLikePlan(plan)).toBe(true)
  expect(
    Approval.looksLikePlan("- update the filter in remaining() to use !t.done\n- add a test that covers a mixed list"),
  ).toBe(true)
  expect(Approval.looksLikePlan(explanation)).toBe(false)
  expect(Approval.looksLikePlan("1. short\n2. list")).toBe(false)
})

test("a Plan reply long enough to be a plan is offered for approval", () => {
  expect(Approval.planToApprove([{ id: "u1", type: "user" }, assistant("a1", plan)])).toBe("a1")
})

test("short replies, tool-only replies and a trailing user message are not", () => {
  expect(Approval.planToApprove([assistant("a1", "Which file do you mean?")])).toBeUndefined()
  expect(Approval.planToApprove([assistant("a1", explanation)])).toBeUndefined()
  expect(Approval.planToApprove([{ id: "a1", type: "assistant", content: [{ type: "tool" }] }])).toBeUndefined()
  expect(Approval.planToApprove([assistant("a1", plan), { id: "u2", type: "user" }])).toBeUndefined()
  expect(Approval.planToApprove([])).toBeUndefined()
})

test("answers map to apply, keep planning, or a typed change", () => {
  expect(Approval.decide(Approval.APPLY)).toEqual({ kind: "apply" })
  expect(Approval.decide([Approval.APPLY])).toEqual({ kind: "apply" })
  expect(Approval.decide(Approval.KEEP)).toEqual({ kind: "keep" })
  expect(Approval.decide("")).toEqual({ kind: "keep" })
  expect(Approval.decide(undefined)).toEqual({ kind: "keep" })
  expect(Approval.decide("  also handle null titles ")).toEqual({ kind: "reply", text: "also handle null titles" })
})

test("questions get an answer, not a plan to apply", () => {
  for (const request of [
    "read claude.md and tell me your understanding",
    "why is the remaining count wrong?",
    "what does remaining() return",
    "Explain how the router picks a provider",
    "walk me through the build",
  ])
    expect([request, Approval.isQuestion(request)]).toEqual([request, true])
  for (const request of [
    "can you fix the remaining count?",
    "remaining() in todo.js returns the wrong number. Fix it.",
    "read the spec and implement the export button",
    "add a dark mode toggle",
    "the counter is wrong",
    "",
  ])
    expect([request, Approval.isQuestion(request)]).toEqual([request, false])
})

test("a change word used as a noun does not make a question a change request", () => {
  expect(Approval.isQuestion("what does the build do?")).toBe(true)
  expect(Approval.isQuestion("explain this change")).toBe(true)
  expect(Approval.isQuestion("build the release and tell me the size")).toBe(false)
  expect(Approval.isQuestion("what does the fix do?")).toBe(true)
  expect(Approval.isQuestion("review the proposed fix and tell me if it works")).toBe(true)
  expect(Approval.isQuestion("tell the team to fix it")).toBe(false)
})

test("finds the plan even when the model replied once more to an app note", () => {
  const messages = [
    { id: "u1", type: "user" },
    assistant("a1", plan),
    { id: "s1", type: "synthetic" },
    assistant("a2", "Noted."),
  ]
  expect(Approval.planToApprove(messages)).toBe("a1")
  expect(Approval.planToApprove([...messages, { id: "u2", type: "user" }, assistant("a3", "Sure.")])).toBeUndefined()
})

test("the Apply prompt says what the plan touches", () => {
  const text =
    "Plan:\n1. Add a migration in db/migrations/0042_drop_legacy.sql that drops the legacy column.\n" +
    "2. Update src/store/users.ts to stop reading it.\n3. Adjust test/users.test.ts, e.g. the fixtures."
  const summary = Approval.summarizePlan(text)
  expect(summary.steps).toBe(3)
  expect(summary.files).toEqual(["db/migrations/0042_drop_legacy.sql", "src/store/users.ts", "test/users.test.ts"])
  expect(summary.risks).toEqual(["data migration", "dropping data"])
  expect(summary.riskiestStep).toStartWith("Add a migration")
  const description = Approval.describePlan(text)
  expect(description).toContain(
    "3 steps · changes db/migrations/0042_drop_legacy.sql, src/store/users.ts, test/users.test.ts",
  )
  expect(description).toContain('Read this step carefully: "Add a migration')
  expect(description).toEndWith("/undo.")
})

test("a plan with no files or risks still explains undo", () => {
  expect(Approval.describePlan("Plan:\n1. Tidy the wording.\n2. Re-read it.")).toBe(
    "2 steps.\nApplying lets the agent edit files. You can roll back everything it changes with /undo.",
  )
})

test("library names and versions are not listed as files", () => {
  expect(
    Approval.summarizePlan("Plan:\n1. Upgrade Node.js and Vue.js to v1.0 in package.json.\n2. Run it.").files,
  ).toEqual(["package.json"])
})

const switchReply =
  "I'm in **Plan mode**, so I haven't changed any files. To proceed with Part 1 (the Shiprocket cancel PR), " +
  "switch me to a build/implement agent and I'll create the branch, make the edits, and raise the PR.\n\n" +
  "A couple of questions before I build:"

test("a reply that says to switch to Build is recognised", () => {
  expect(Approval.asksToSwitch(switchReply)).toBe(true)
  expect(Approval.asksToSwitch("Plan mode is active, so you need to switch to Build mode first.")).toBe(true)
  expect(Approval.asksToSwitch("Change to the build agent and I will apply it.")).toBe(true)
  expect(Approval.asksToSwitch("Exit plan mode and I'll make the change.")).toBe(true)
  expect(
    Approval.asksToSwitch(
      "One note: I'm in Plan mode, so I can't create the file yet. If this looks right, switch me to a normal agent (or tell me to proceed) and I'll build it.",
    ),
  ).toBe(true)
  expect(Approval.asksToSwitch("Switch to an implementation agent when you're ready.")).toBe(true)
  expect(Approval.asksToSwitch("Move the logger to the default mode handler.")).toBe(false)
  expect(Approval.asksToSwitch("1. Change the webpack build mode to production.")).toBe(false)
  expect(Approval.asksToSwitch("The build agent runs after you approve.")).toBe(false)
  expect(Approval.asksToSwitch(explanation)).toBe(false)
})

test("a switch request is offered even when it is not a list of steps, and after the agent's questions", () => {
  expect(Approval.replyToOffer([{ id: "u1", type: "user" }, assistant("a1", switchReply)])).toEqual({
    messageID: "a1",
    switchRequested: true,
  })
  // The agent asked questions (tool calls) after proposing the work, then replied briefly.
  const afterQuestions = [
    { id: "u1", type: "user" },
    assistant("a1", switchReply),
    { id: "a2", type: "assistant", content: [{ type: "tool" }] },
    assistant("a3", "Thanks, that settles it."),
  ]
  expect(Approval.replyToOffer(afterQuestions)).toEqual({ messageID: "a1", switchRequested: true })
  expect(Approval.replyToOffer([...afterQuestions, { id: "u2", type: "user" }])).toBeUndefined()
  expect(Approval.replyToOffer([{ id: "u1", type: "user" }, assistant("a1", plan)])).toEqual({
    messageID: "a1",
    switchRequested: false,
  })
})

test("switching answers apply without the plan prompt", () => {
  expect(Approval.decide(Approval.SWITCH)).toEqual({ kind: "apply", switchOnly: true })
})
