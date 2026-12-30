import { describe, expect, test } from "bun:test"
import { Form } from "@opencode/core/form"
import { Session } from "@opencode/core/session"
import type { Plugin as PluginApi } from "@opencode/plugin/effect"
import { Deferred, Effect, Queue, Stream } from "effect"
import { it } from "./lib/effect"
import { host } from "./plugin/host"
import {
  BILLING_URL,
  CONTINUE_ON_AUTO,
  creditsOut,
  MODEL_APIS_URL,
  noticeForm,
  noticeFromHeaders,
  noticeFromRefusal,
  planOffer,
  PLANS_URL,
  Plugin,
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
    const plan = noticeForm({ kind: "no-credits", auto: true }, planOffer(header(dev))).choices[0]
    expect(plan?.label).toBe("Get Dev: $15 a month")
    expect(plan?.description).not.toContain("Then")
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

describe("whether credits are gone", () => {
  test("follows what an answer says, and stays as it was when it says nothing", () => {
    expect(creditsOut(true, { kind: "free-tier", reason: "credits-exhausted" })).toBe(true)
    expect(creditsOut(true, { kind: "free-tier", reason: "budget-reached" })).toBeUndefined()
    expect(creditsOut(false, { kind: "no-credits", auto: false })).toBe(true)
    expect(creditsOut(true, undefined)).toBe(false)
    expect(creditsOut(true, { kind: "low" })).toBe(false)
    expect(creditsOut(false, undefined)).toBeUndefined()
  })

  test("a request too large for what is left does not mean they are gone", () => {
    const body = "Your remaining Atlara credit is not enough for a request this large."
    expect(creditsOut(false, { kind: "no-credits", auto: false }, body)).toBeUndefined()
  })
})

describe("a model refused for credits", () => {
  const sessionID = Session.ID.make("ses_credits")
  type Asked = { readonly labels: string[]; readonly answer: (label: string) => Effect.Effect<unknown> }

  /** Runs the plugin with stubbed sessions and forms; `respond` is one answer from Atlara Cloud. */
  const run = Effect.fnUntraced(function* (options: { child?: boolean } = {}) {
    const did: string[] = []
    const asked: Asked[] = []
    let open = 0
    let hook: ((event: unknown) => Effect.Effect<void>) | undefined
    const events = yield* Queue.unbounded<unknown>()
    // SAFETY (all casts below): each stub returns only the fields the plugin reads.
    const session: Partial<PluginApi.Context["session"]> = {
      hook: ((_name: string, run: typeof hook) => Effect.sync(() => void (hook = run))) as never,
      get: () => Effect.succeed({ id: sessionID, parentID: options.child ? "ses_parent" : undefined }) as never,
      switchModel: (input) => Effect.sync(() => void did.push(`model ${input.model.id}`)) as never,
      synthetic: (input) => Effect.sync(() => void did.push(input.description ?? "")) as never,
    }
    const forms = {
      ask: (input: Form.CreateInput) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<unknown>()
          const field = input.fields[0]
          asked.push({
            labels: field?.type === "string" ? (field.options ?? []).map((option) => option.label) : [],
            answer: (choice) => Deferred.succeed(done, { status: "answered", answer: { choice } }),
          })
          open++
          return yield* Deferred.await(done).pipe(Effect.ensuring(Effect.sync(() => void open--)))
        }),
    }
    yield* Plugin.effect(
      host({
        session,
        rpc: { register: () => Effect.succeed({ dispose: Effect.void }) } as never,
        event: { subscribe: () => Stream.fromQueue(events) as never },
      }),
    ).pipe(Effect.provideService(Form.Service, forms as never))
    const settle = Effect.gen(function* () {
      for (let i = 0; i < 30; i++) yield* Effect.yieldNow
    })
    yield* settle
    const respond = (kind: string, model = "glm-5") =>
      Effect.suspend(() =>
        hook!({
          sessionID,
          kind,
          model: { id: model },
          response: new Response(JSON.stringify({ error: { code: "insufficient_credits" } }), { status: 402 }),
        }),
      ).pipe(
        // Reading a response's text takes a real turn of the event loop.
        Effect.andThen(Effect.promise(() => Bun.sleep(1))),
        Effect.andThen(settle),
      )
    return {
      did,
      asked,
      settle,
      respond,
      freeTier: Effect.suspend(() =>
        hook!({
          sessionID,
          kind: "primary",
          model: { id: "auto" },
          response: new Response("{}", {
            headers: { "x-atlara-service-tier": "best-effort-free", "x-atlara-fallback-reason": "credits-exhausted" },
          }),
        }),
      ).pipe(Effect.andThen(settle)),
      open: () => open,
      started: Queue.offer(events, { type: "session.execution.started", data: { sessionID } }).pipe(
        Effect.andThen(settle),
      ),
    }
  })

  it.effect("goes on with Auto only when chosen", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.respond("primary")
      expect(plugin.asked[0]?.labels[0]).toBe(CONTINUE_ON_AUTO)
      expect(plugin.did).toEqual([])
      yield* plugin.asked[0]!.answer(CONTINUE_ON_AUTO)
      yield* plugin.settle
      expect(plugin.did).toEqual(["model auto", "Not enough credits for the model you chose. Continuing on Auto."])
      // The card just said that Auto answers with free models; the free tier card would say it again.
      yield* plugin.freeTier
      expect(plugin.asked).toHaveLength(1)
    }),
  )

  it.effect("asks at every refusal, and changes nothing on Not now", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.respond("primary")
      yield* plugin.asked[0]!.answer("Not now")
      yield* plugin.settle
      yield* plugin.respond("primary", "opus")
      expect(plugin.asked).toHaveLength(2)
      expect(plugin.did).toEqual([])
    }),
  )

  it.effect("closes when the session runs again", () =>
    Effect.gen(function* () {
      const plugin = yield* run()
      yield* plugin.respond("primary")
      expect(plugin.open()).toBe(1)
      yield* plugin.started
      expect(plugin.open()).toBe(0)
      expect(plugin.did).toEqual([])
    }),
  )

  it.effect(
    "does not ask for the request that names a session, a helper session, or Auto itself with this choice",
    () =>
      Effect.gen(function* () {
        const plugin = yield* run()
        yield* plugin.respond("title")
        expect(plugin.asked).toHaveLength(0)
        // A refused compaction stops the task just as a refused reply does.
        const long = yield* run()
        yield* long.respond("compaction")
        expect(long.asked[0]?.labels[0]).toBe(CONTINUE_ON_AUTO)
        yield* plugin.respond("primary", "auto")
        expect(plugin.asked[0]?.labels).not.toContain(CONTINUE_ON_AUTO)
        const child = yield* run({ child: true })
        yield* child.respond("primary")
        expect(child.asked).toHaveLength(0)
      }),
  )
})
