import { describe, expect, test } from "bun:test"
import {
  BILLING_URL,
  MODEL_APIS_URL,
  noticeForm,
  noticeFromHeaders,
  noticeFromRefusal,
  planOffer,
  PLANS_URL,
} from "../src/plugin/atlara-credits"

const headers = (values: Record<string, string>) => new Headers(values)

describe("noticeFromHeaders", () => {
  test("a free-tier answer, with its reason", () => {
    expect(
      noticeFromHeaders(
        headers({ "X-Atlara-Service-Tier": "best-effort-free", "X-Atlara-Fallback-Reason": "credits-exhausted" }),
      ),
    ).toEqual({ kind: "free-tier", reason: "credits-exhausted" })
    expect(
      noticeFromHeaders(
        headers({ "X-Atlara-Service-Tier": "best-effort-free", "X-Atlara-Fallback-Reason": "budget-reached" }),
      ),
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

describe("noticeFromRefusal", () => {
  const body = (code: string) => JSON.stringify({ error: { code, message: "..." } })

  test("the daily free allowance, and a model without credits for it", () => {
    expect(noticeFromRefusal(402, body("best_effort_daily_limit"), "auto")).toEqual({ kind: "daily-limit" })
    expect(noticeFromRefusal(402, body("insufficient_credits"), "glm-5")).toEqual({ kind: "no-credits", auto: false })
    expect(noticeFromRefusal(402, body("insufficient_credits"), "auto")).toEqual({ kind: "no-credits", auto: true })
  })

  test("any other refusal says nothing", () => {
    expect(noticeFromRefusal(402, body("credit_cap_reached"), "auto")).toBeUndefined()
    expect(noticeFromRefusal(429, body("best_effort_rate_limited"), "auto")).toBeUndefined()
  })
})

describe("the plan offer", () => {
  const header = (value: object) => headers({ "X-Atlara-Plan-Offer": JSON.stringify(value) })
  const dev = { plan: "dev", name: "Dev", credits: 1575, price_usd: 15 }

  test("with the first-months discount", () => {
    const offer = planOffer(header({ ...dev, first_price_usd: 12.5, first_months: 1 }))
    const [first, second] = noticeForm({ kind: "daily-limit" }, offer).choices
    expect(first?.label).toBe("Get Dev: first month $12.50")
    expect(first?.description).toContain("1,575 credits a month")
    expect(first?.description).toContain("Then $15 a month")
    expect(first?.url).toBe(PLANS_URL)
    expect(second?.label).toBe("Add credits")
  })

  test("a discount over several months", () => {
    const offer = planOffer(header({ ...dev, first_price_usd: 12.5, first_months: 3 }))
    expect(noticeForm({ kind: "low" }, offer).choices[0]?.label).toBe("Get Dev: $12.50 a month for 3 months")
  })

  test("without a discount it shows the normal price only", () => {
    const [first] = noticeForm({ kind: "no-credits", auto: false }, planOffer(header(dev))).choices
    expect(first?.label).toBe("Get Dev: $15 a month")
    expect(first?.description).not.toContain("Then")
  })

  test("nothing is offered without a readable offer, or for a workspace's own budget", () => {
    expect(planOffer(headers({}))).toBeUndefined()
    expect(planOffer(headers({ "X-Atlara-Plan-Offer": "{" }))).toBeUndefined()
    expect(planOffer(header({ name: "Dev" }))).toBeUndefined()
    expect(noticeForm({ kind: "daily-limit" }).choices[0]?.url).toBe(BILLING_URL)
    const budget = noticeForm({ kind: "free-tier", reason: "budget-reached" }, planOffer(header(dev)))
    expect(budget.choices.some((choice) => choice.url === PLANS_URL)).toBe(false)
  })
})
