import { describe, expect, test } from "bun:test"
import { BILLING_URL, MODEL_APIS_URL, noticeForm, noticeFromHeaders } from "../src/plugin/atlara-credits"

const headers = (values: Record<string, string>) => new Headers(values)

describe("noticeFromHeaders", () => {
  test("a free-tier answer, with its reason", () => {
    expect(
      noticeFromHeaders(
        headers({ "X-Atlara-Service-Tier": "best-effort-free", "X-Atlara-Fallback-Reason": "credits-exhausted" }),
      ),
    ).toEqual({ kind: "free-tier", reason: "credits-exhausted" })
    expect(
      noticeFromHeaders(headers({ "X-Atlara-Service-Tier": "best-effort-free", "X-Atlara-Fallback-Reason": "budget-reached" })),
    ).toEqual({ kind: "free-tier", reason: "budget-reached" })
  })

  test("a free-tier answer without a reason reads as credits gone", () => {
    expect(noticeFromHeaders(headers({ "X-Atlara-Service-Tier": "best-effort-free" }))).toEqual({
      kind: "free-tier",
      reason: "credits-exhausted",
    })
  })

  test("a free-tier reason on a reply the free tier did not serve says nothing", () => {
    // The router keeps the reason on its error when nothing could serve; the error shows as it is.
    expect(noticeFromHeaders(headers({ "X-Atlara-Fallback-Reason": "credits-exhausted" }))).toBeUndefined()
  })

  test("an own key that was refused", () => {
    expect(
      noticeFromHeaders(headers({ "X-Atlara-Fallback-Reason": "byok-failed", "X-Atlara-BYOK-Provider": "openai" })),
    ).toEqual({ kind: "byok-failed", provider: "openai" })
    expect(noticeFromHeaders(headers({ "X-Atlara-Fallback-Reason": "byok-failed" }))).toEqual({ kind: "byok-failed" })
  })

  test("credits running low", () => {
    expect(noticeFromHeaders(headers({ "X-Atlara-Credits-Low": "true" }))).toEqual({ kind: "low" })
  })

  test("the free tier wins over low credits", () => {
    expect(
      noticeFromHeaders(headers({ "X-Atlara-Service-Tier": "best-effort-free", "X-Atlara-Credits-Low": "true" }))?.kind,
    ).toBe("free-tier")
  })

  test("an ordinary paid reply says nothing", () => {
    expect(noticeFromHeaders(headers({ "X-Atlara-Service-Tier": "realtime" }))).toBeUndefined()
    expect(noticeFromHeaders(headers({}))).toBeUndefined()
  })
})

describe("noticeForm", () => {
  test("out of credits offers credits, the app, and keeping the free tier", () => {
    const form = noticeForm({ kind: "free-tier", reason: "credits-exhausted" })
    expect(form.description).toContain("credits have run out")
    expect(form.description).toContain("Settings > Providers")
    expect(form.choices.map((choice) => choice.url)).toEqual([BILLING_URL, expect.any(String), undefined])
  })

  test("a budget says so, not that credits ran out", () => {
    const form = noticeForm({ kind: "free-tier", reason: "budget-reached" })
    expect(form.description).toContain("monthly budget")
    expect(form.description).not.toContain("credits have run out")
  })

  test("a refused own key names the provider and links to Model APIs", () => {
    const form = noticeForm({ kind: "byok-failed", provider: "openai" })
    expect(form.title).toBe("Your OpenAI key was refused")
    expect(form.choices[0]?.url).toBe(MODEL_APIS_URL)
  })
})
