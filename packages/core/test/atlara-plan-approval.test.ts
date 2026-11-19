// ATLARA: plan -> approve -> apply decisions.
import { expect, test } from "bun:test"
import { AtlaraPlanApprovalPlugin as Approval } from "@opencode/core/plugin/atlara-plan-approval"

const assistant = (id: string, text: string) => ({ id, type: "assistant", content: [{ type: "text", text }] })
const plan = "1. Change remaining() to count items that are not done. 2. Add a test for an empty list and a mixed list."

test("a Plan reply long enough to be a plan is offered for approval", () => {
  expect(Approval.planToApprove([{ id: "u1", type: "user" }, assistant("a1", plan)])).toBe("a1")
})

test("short replies, tool-only replies and a trailing user message are not", () => {
  expect(Approval.planToApprove([assistant("a1", "Which file do you mean?")])).toBeUndefined()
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
