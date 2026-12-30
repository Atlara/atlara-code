import { describe, expect, test } from "bun:test"
import type { AtlaraPlanLimit } from "@opencode/schema/atlara-plan-limit"
import { planLimitOptions, selectedOption } from "./atlara-plan-limit-options"

const state = (input: Partial<AtlaraPlanLimit.State>): AtlaraPlanLimit.State => ({
  plan: "chatgpt",
  phase: "asking",
  resetsAt: 1,
  files: 0,
  steps: 0,
  ...input,
})

describe("planLimitOptions", () => {
  test("suggests this computer when its model can hold the conversation", () => {
    expect(planLimitOptions(state({ computer: { model: "qwen3.5:4b", fits: true }, cloud: { credits: 45 } }))).toEqual({
      options: ["computer", "cloud", "wait"],
      suggested: "computer",
    })
  })

  test("suggests Atlara Cloud when the conversation is too long for this computer", () => {
    expect(planLimitOptions(state({ computer: { model: "qwen3.5:4b", fits: false }, cloud: {} }))).toEqual({
      options: ["cloud", "computer", "wait"],
      suggested: "cloud",
    })
  })

  test("does not offer to wait without a time", () => {
    expect(planLimitOptions(state({ resetsAt: undefined, cloud: {} })).options).toEqual(["cloud"])
  })

  test("offers to set something up when nothing else is there, and suggests nothing", () => {
    expect(planLimitOptions(state({ resetsAt: undefined }))).toEqual({ options: ["connect", "setup", "other"] })
  })
})

describe("selectedOption", () => {
  const both = planLimitOptions(state({ computer: { model: "a", fits: true }, cloud: {} }))
  const cloudOnly = planLimitOptions(state({ cloud: {} }))

  test("starts on the suggestion and keeps what was picked", () => {
    expect(selectedOption(null, undefined, both)).toBe("computer")
    expect(selectedOption(null, undefined, cloudOnly)).toBe("cloud")
    expect(selectedOption("computer", "wait", both)).toBe("wait")
  })

  test("never moves by itself from a free way to Atlara Cloud", () => {
    expect(selectedOption("computer", undefined, cloudOnly)).toBeUndefined()
    expect(selectedOption("computer", "computer", cloudOnly)).toBeUndefined()
    expect(selectedOption(undefined, undefined, cloudOnly)).toBeUndefined()
    expect(selectedOption(undefined, "cloud", cloudOnly)).toBe("cloud")
    expect(selectedOption(undefined, undefined, both)).toBe("computer")
  })

  test("points at Atlara Cloud once it is connected", () => {
    expect(selectedOption("connect", "connect", cloudOnly)).toBe("cloud")
  })
})
