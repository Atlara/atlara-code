import { describe, expect, test } from "bun:test"
import { cloudKeyFingerprint, formatStamp, parseStamp, serviceDecision } from "./atlara-service-stamp"

describe("Atlara background service stamp", () => {
  const key = cloudKeyFingerprint("ak-one")
  const other = cloudKeyFingerprint("ak-two")

  test.each([
    { name: "same settings, no key", previous: ["s", ""], current: ["s", ""], decision: "keep" },
    { name: "same settings, same key", previous: ["s", key], current: ["s", key], decision: "keep" },
    { name: "settings changed", previous: ["s", ""], current: ["t", ""], decision: "restart" },
    { name: "settings changed on a launch without the key", previous: ["s", key], current: ["t", ""], decision: "restart" },
    { name: "the key arrives (opened from Atlara)", previous: ["s", ""], current: ["s", key], decision: "restart" },
    { name: "a different key", previous: ["s", key], current: ["s", other], decision: "restart" },
    { name: "a launch without the key keeps a service that has one", previous: ["s", key], current: ["s", ""], decision: "keep-if-running" },
  ])("$name", ({ previous, current, decision }) =>
    expect(
      serviceDecision({ settings: previous[0], cloudKey: previous[1] }, { settings: current[0], cloudKey: current[1] }),
    ).toBe(decision),
  )

  test("the saved stamp round-trips, and an older stamp (settings only) had no key", () => {
    expect(parseStamp(formatStamp({ settings: "s", cloudKey: key }))).toEqual({ settings: "s", cloudKey: key })
    expect(parseStamp("s\n")).toEqual({ settings: "s", cloudKey: "" })
    expect(parseStamp("")).toEqual({ settings: "", cloudKey: "" })
  })

  test("only a fingerprint of the key is kept, and a blank key is none", () => {
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(key).not.toContain("ak-one")
    expect(cloudKeyFingerprint("  ak-one  ")).toBe(key)
    expect(cloudKeyFingerprint("  ")).toBe("")
    expect(cloudKeyFingerprint(undefined)).toBe("")
  })
})
