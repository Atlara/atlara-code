import { describe, expect, test } from "bun:test"
import { KEYS_URL, keyProblem, replyMessage, statusMessage } from "../src/plugin/atlara-cloud-key"

const body = (code: string) => JSON.stringify({ error: { code, message: "router text" } })

describe("keyProblem", () => {
  test("a revoked key", () => {
    expect(keyProblem(401, body("api_key_revoked"))).toEqual({ code: "api_key_revoked" })
  })

  test("an unknown key", () => {
    expect(keyProblem(401, body("invalid_api_key"))).toEqual({ code: "invalid_api_key" })
  })

  test("an unlinked device", () => {
    expect(keyProblem(403, body("device_unlinked"))).toEqual({ code: "device_unlinked" })
  })

  test("other rejections are not a dead key", () => {
    // Out of credits, a declined model or an approval still pending: signing in again would not help.
    expect(keyProblem(402, body("insufficient_credits"))).toBeUndefined()
    expect(keyProblem(403, body("model_not_enabled"))).toBeUndefined()
    expect(keyProblem(401, body("api_key_pending_approval"))).toBeUndefined()
    expect(keyProblem(500, body("api_key_revoked"))).toBeUndefined()
  })

  test("a body that is not the router's JSON", () => {
    expect(keyProblem(401, "<html>Unauthorized</html>")).toBeUndefined()
    expect(keyProblem(401, "")).toBeUndefined()
  })
})

describe("messages", () => {
  test("a dead key's reply says how to fix it and links the API Keys page", () => {
    const text = replyMessage({ code: "api_key_revoked" })
    expect(text.startsWith("Atlara Cloud: this API key was revoked")).toBe(true)
    expect(text).toContain("Needs sign-in")
    expect(text).toContain(KEYS_URL)
  })

  test("an unlinked device points at the Atlara app, not a key", () => {
    expect(replyMessage({ code: "device_unlinked" })).not.toContain(KEYS_URL)
    expect(statusMessage({ code: "device_unlinked" })).toContain("no longer linked")
  })

  test("the status says what happened", () => {
    expect(statusMessage({ code: "invalid_api_key" })).toBe(
      "This Atlara Cloud key is not recognised. Sign in again to get a new one.",
    )
  })
})
