// ATLARA: challenge mode rules.
import { expect, test } from "bun:test"
import { AtlaraChallenge as Challenge } from "@opencode/core/plugin/atlara-challenge"
import { AtlaraPlanApprovalPlugin as Approval } from "@opencode/core/plugin/atlara-plan-approval"

const smallPlan = "Plan:\n1. Fix the filter in remaining() in todo.js.\n2. Add a test for a mixed list of items."
const riskyPlan = "Plan:\n1. Add a migration that drops the legacy column.\n2. Update the query that reads it."
const bigPlan = "Plan:\n1. Add a field.\n2. Read it in the form.\n3. Save it.\n4. Show it in the list.\n5. Add tests."

test("level precedence: the developer's opt-out, then the repo, then the app, then Sometimes", () => {
  expect(Challenge.resolveLevel({ optedOut: true, repo: "mentor", app: "mentor" })).toBe("off")
  expect(Challenge.resolveLevel({ optedOut: false, repo: "mentor", app: "off" })).toBe("mentor")
  expect(Challenge.resolveLevel({ optedOut: false, repo: undefined, app: "OFF" })).toBe("off")
  expect(Challenge.resolveLevel({ optedOut: false, repo: "nonsense", app: undefined })).toBe("sometimes")
})

test("Sometimes challenges risky or big plans, once per session", () => {
  const base = { level: "sometimes" as const, request: "fix the counter", askedInSession: 0 }
  expect(Challenge.shouldChallenge({ ...base, plan: smallPlan })).toBe(false)
  expect(Challenge.shouldChallenge({ ...base, plan: riskyPlan })).toBe(true)
  expect(Challenge.shouldChallenge({ ...base, plan: bigPlan })).toBe(true)
  expect(Challenge.shouldChallenge({ ...base, plan: riskyPlan, askedInSession: 1 })).toBe(false)
})

test("Mentor challenges every plan; Off and hurried requests never", () => {
  const base = { plan: smallPlan, request: "fix the counter", askedInSession: 3 }
  expect(Challenge.shouldChallenge({ ...base, level: "mentor" })).toBe(true)
  expect(Challenge.shouldChallenge({ ...base, level: "off" })).toBe(false)
  expect(Challenge.shouldChallenge({ ...base, level: "mentor", request: "hotfix: prod is down, just do it" })).toBe(
    false,
  )
})

test("risk words match whole words only", () => {
  expect(Challenge.isRisky("Plan:\n1. Update the author name.\n2. Fix the tokenizer comment.")).toBe(false)
  expect(Challenge.isRisky("Plan:\n1. Rotate the API token.\n2. Update the docs.")).toBe(true)
})

test("multi-word risk phrases match (the word boundaries sit outside the phrase)", () => {
  expect(Challenge.isRisky("Plan:\n1. Rename a field in the public API.\n2. Update callers.")).toBe(true)
  expect(Challenge.isRisky("Plan:\n1. Note the breaking change.\n2. Bump the version.")).toBe(true)
  expect(Challenge.isRisky("Plan:\n1. Keep it backward-compatible.\n2. Add a shim.")).toBe(true)
})

test("the approval after a challenge offers to stop challenging", () => {
  expect(Approval.decide(Approval.APPLY_AND_STOP)).toEqual({ kind: "apply", stopChallenging: true })
})

test("finds the plan's request, and notices when the developer took over after a challenge", () => {
  const messages = [
    { id: "u1", type: "user", text: "fix the counter" },
    { id: "p1", type: "assistant", content: [{ type: "text", text: riskyPlan }] },
    { id: "n1", type: "synthetic", metadata: { source: Approval.CHALLENGE_SOURCE, planID: "p1" } },
    { id: "a2", type: "assistant", content: [{ type: "text", text: "Right: the migration drops it." }] },
  ]
  expect(Approval.planAndRequest(messages, "p1")).toEqual({ plan: riskyPlan, request: "fix the counter" })
  expect(Approval.developerSpokeAfterChallenge(messages, "p1")).toBe(false)
  expect(Approval.developerSpokeAfterChallenge([...messages, { id: "u2", type: "user", text: "wait" }], "p1")).toBe(
    true,
  )
})

test("rubber-stamping: approving faster than a skim counts, reading does not", () => {
  const words = Array.from({ length: 80 }, () => "word").join(" ") // 80 words: a 10 s skim
  expect(Challenge.rubberStamped(words, 3)).toBe(true)
  expect(Challenge.rubberStamped(words, 12)).toBe(false)
  expect(Challenge.rubberStamped("Plan:\n1. Fix it.\n2. Test it.", 2)).toBe(true) // under the 4 s minimum
  expect(Challenge.rubberStamped("Plan:\n1. Fix it.\n2. Test it.", 5)).toBe(false)
})

test("Sometimes checks small plans too once the developer keeps rubber-stamping", () => {
  const base = { level: "sometimes" as const, plan: smallPlan, request: "fix the counter" }
  expect(Challenge.shouldChallenge({ ...base, askedInSession: 0, rubberStamps: 1 })).toBe(false)
  expect(Challenge.shouldChallenge({ ...base, askedInSession: 0, rubberStamps: 2 })).toBe(true)
  expect(Challenge.shouldChallenge({ ...base, askedInSession: 1, rubberStamps: 3 })).toBe(true)
  expect(Challenge.shouldChallenge({ ...base, askedInSession: 2, rubberStamps: 3 })).toBe(false)
  expect(Challenge.shouldChallenge({ ...base, level: "off", askedInSession: 0, rubberStamps: 5 })).toBe(false)
  expect(Challenge.shouldChallenge({ ...base, request: "hotfix now", askedInSession: 0, rubberStamps: 5 })).toBe(false)
})

test("risk areas are named for the developer", () => {
  expect(Challenge.riskAreas(riskyPlan)).toEqual(["data migration", "dropping data"])
  expect(Challenge.riskAreas(smallPlan)).toEqual([])
})
