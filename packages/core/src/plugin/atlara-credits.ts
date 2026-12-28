export * as AtlaraCreditsPlugin from "./atlara-credits.js"

// ATLARA: say it when Atlara Cloud credits run low, run out, or the workspace's own provider key was refused.
//
// On Auto, a workspace whose credits ran out is not stopped: Atlara answers with free models instead (the free tier).
// That is better than an error, but on 2026-12-15 a new developer was moved there with nothing said anywhere, so all
// they would have seen is weaker answers. Atlara's responses say what happened in headers (set by the router):
//
//   X-Atlara-Service-Tier: best-effort-free  + X-Atlara-Fallback-Reason   the free tier answered, and why
//   X-Atlara-Credits-Low: true                                             the wallet is under its low point
//   X-Atlara-Fallback-Reason: byok-failed     + X-Atlara-BYOK-Provider     the workspace's own provider key was refused
//                                                                           and Atlara's provider answered, billed to
//                                                                           the workspace's credits
//   X-Atlara-Plan-Offer: {...}                                              the plan this workspace could buy, with its
//                                                                           price now (PlanOffer); absent when it has one
//
// Two refusals (HTTP 402) get a notice too, since only an error line said so before: today's free allowance is used
// up, and a model that needs credits the workspace does not have.
//
// Each becomes a short form (shown like the model suggestion): what happened and the ways forward. It is an offer,
// not a question: the reply goes on while it shows, it closes by itself after NOTICE_TIMEOUT, and each kind is shown
// once per session ("low" once per run). Sub-agent sessions never show it. Choosing a link opens it in the browser.
// A provider connected directly in Atlara Code (OpenAI, Anthropic, ...) never reaches Atlara; its own errors show as
// they always have.

import { define } from "@opencode/plugin/effect/plugin"
import type { Session } from "@opencode/schema/session"
import { openUrl } from "@opencode/util/open"
import { Duration, Effect, FiberMap, Option } from "effect"
import { Form } from "../form.js"
import { Provider } from "../provider.js"
import { PROVIDER_ID } from "./atlara-cloud.js"
import { remember } from "./atlara-titles.js"

export const BILLING_URL = "https://cloud.atlara.ai/enterprise#/billing"
export const MODEL_APIS_URL = "https://cloud.atlara.ai/enterprise#/modelapis"
export const PLANS_URL = "https://cloud.atlara.ai/plans?from=code"
export const APP_URL = "https://cloud.atlara.ai/enterprise#/addmachine"

/** Long enough to read; it never blocks the session, so it can stay up a while. */
export const NOTICE_TIMEOUT = Duration.seconds(90)

/** The plan to offer, from the router. `first` is set while the first-months discount applies to this workspace. */
export type PlanOffer = {
  readonly name: string
  readonly credits: number
  readonly price: number
  readonly first?: { readonly price: number; readonly months: number }
}

export type Notice =
  | { readonly kind: "free-tier"; readonly reason: string }
  | { readonly kind: "low" }
  | { readonly kind: "daily-limit" }
  | { readonly kind: "no-credits"; readonly auto: boolean }
  | { readonly kind: "byok-failed"; readonly provider?: string }

/** What an Atlara Cloud response says about credits, or undefined when there is nothing to tell. */
export function noticeFromHeaders(headers: Headers): Notice | undefined {
  const reason = headers.get("x-atlara-fallback-reason")?.trim() ?? ""
  if (headers.get("x-atlara-service-tier")?.trim() === "best-effort-free")
    return { kind: "free-tier", reason: reason || "credits-exhausted" }
  if (reason === "byok-failed") {
    const provider = headers.get("x-atlara-byok-provider")?.trim()
    return { kind: "byok-failed", ...(provider ? { provider } : {}) }
  }
  if (headers.get("x-atlara-credits-low")?.trim() === "true") return { kind: "low" }
  return undefined
}

/** What a refusal (HTTP 402) from Atlara Cloud says about credits, or undefined for any other refusal. */
export function noticeFromRefusal(status: number, body: string, model: string): Notice | undefined {
  if (status !== 402) return undefined
  if (body.includes('"best_effort_daily_limit"')) return { kind: "daily-limit" }
  if (body.includes('"insufficient_credits"')) return { kind: "no-credits", auto: model === "auto" }
  return undefined
}

const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0

/** The plan offer on a response, or undefined when there is none or it can't be read in full. */
export function planOffer(headers: Headers): PlanOffer | undefined {
  try {
    const raw = JSON.parse(headers.get("x-atlara-plan-offer") ?? "null") as Record<string, unknown> | null
    if (!raw || typeof raw["name"] !== "string" || !raw["name"]) return undefined
    const { name, credits, price_usd: price, first_price_usd: first, first_months: months } = raw
    if (!positive(credits) || !positive(price)) return undefined
    return { name, credits, price, ...(positive(first) && positive(months) ? { first: { price: first, months } } : {}) }
  } catch {
    return undefined
  }
}

const money = (usd: number) => (Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`)

/** The offer as a choice: "Get Dev: first month $12.50", then what it includes and the normal price. */
function planChoice(offer: PlanOffer): Choice {
  const includes = `${offer.credits.toLocaleString("en-US")} credits a month, for coding here and for your own apps through the API`
  if (!offer.first)
    return { label: `Get ${offer.name}: ${money(offer.price)} a month`, description: includes, url: PLANS_URL }
  const { price, months } = offer.first
  return {
    label: `Get ${offer.name}: ${months === 1 ? `first month ${money(price)}` : `${money(price)} a month for ${months} months`}`,
    description: `${includes}. Then ${money(offer.price)} a month`,
    url: PLANS_URL,
  }
}

/** Router provider ids as people write them; any other id is shown as it is. */
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Gemini",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  deepinfra: "DeepInfra",
  groq: "Groq",
  xai: "xAI",
  mistral: "Mistral",
}

type Choice = { readonly label: string; readonly description: string; readonly url?: string }

/** The form for a notice: title, what happened, and the choices. The last choice opens nothing. */
export function noticeForm(
  notice: Notice,
  offer?: PlanOffer,
): { title: string; description: string; choices: ReadonlyArray<Choice> } {
  const plan = offer ? [planChoice(offer)] : []
  const addCredits = {
    label: offer ? "Add credits" : "Add credits or go Pro",
    description: "Opens Billing on cloud.atlara.ai",
    url: BILLING_URL,
  }
  const app = {
    label: "Get the Atlara app",
    description: "Run models on this computer: they use no credits",
    url: APP_URL,
  }
  const ownKey =
    "You can also connect your own provider (OpenAI, Anthropic, Gemini and more) in Settings > Providers; " +
    "those requests are billed by that provider."
  if (notice.kind === "free-tier") {
    const why =
      notice.reason === "budget-reached"
        ? "Your workspace reached its monthly budget"
        : notice.reason === "device-limit"
          ? "This computer reached its monthly cloud limit"
          : "Your Atlara credits have run out"
    return {
      title: "You're on Atlara's free tier",
      description: [
        `${why}, so Auto is answering with free models instead of stopping. They are slower and less capable ` +
          "than the models you were using.",
        ownKey,
      ].join("\n"),
      choices: [
        // A budget or a computer's limit is the workspace's own setting: a plan does not lift it.
        ...(notice.reason === "credits-exhausted" ? plan : []),
        notice.reason === "credits-exhausted" ? addCredits : { ...addCredits, label: "Raise the limit or add credits" },
        app,
        { label: "Keep the free tier for now", description: "Not shown again in this session" },
      ],
    }
  }
  if (notice.kind === "low")
    return {
      title: "Atlara credits are running low",
      description: [
        "When they run out, Auto keeps answering with free models, which are slower and less capable.",
        ownKey,
      ].join("\n"),
      choices: [
        ...plan,
        addCredits,
        app,
        { label: "Not now", description: "Not shown again until Atlara Code restarts" },
      ],
    }
  if (notice.kind === "daily-limit")
    return {
      title: "You've used today's free allowance",
      description: ["Free models are available again at 00:00 UTC. To keep going now, use credits.", ownKey].join("\n"),
      choices: [...plan, addCredits, app, { label: "Wait until then", description: "Not shown again in this session" }],
    }
  if (notice.kind === "no-credits")
    return {
      title: "Not enough Atlara credits",
      description: [
        notice.auto
          ? "There are not enough credits left for this request."
          : "This model uses credits, and there are not enough left for this request. Atlara Auto can answer with " +
            "free models instead: pick it under the message box.",
        ownKey,
      ].join("\n"),
      choices: [...plan, addCredits, app, { label: "Not now", description: "Not shown again in this session" }],
    }
  const provider = PROVIDER_NAMES[notice.provider ?? ""] ?? notice.provider ?? "provider"
  return {
    title: `Your ${provider} key was refused`,
    description:
      `Your own ${provider} key, saved in Atlara, did not work for this request (often it is out of credit or over ` +
      "a limit), so Atlara answered with its own provider and billed your Atlara credits. Check the key's balance " +
      `with ${provider}, or update it on the Model APIs page.`,
    choices: [
      { label: "Open Model APIs", description: "Opens cloud.atlara.ai", url: MODEL_APIS_URL },
      { label: "OK", description: "Not shown again in this session" },
    ],
  }
}

export const Plugin = define({
  id: "atlara.credits",
  effect: Effect.fn(function* (ctx) {
    const forms = yield* Form.Service
    // "<session>:<kind>" already shown, and whether the low-credits notice was shown in this run.
    const shown = new Set<string>()
    let lowShown = false
    const pending = yield* FiberMap.make<string>()

    const show = Effect.fn("AtlaraCredits.show")(function* (
      sessionID: Session.ID,
      notice: Notice,
      offer: PlanOffer | undefined,
    ) {
      const form = noticeForm(notice, offer)
      const answered = yield* forms
        .ask({
          sessionID,
          title: form.title,
          metadata: { kind: "atlara.credits", notice: notice.kind },
          fields: [
            {
              key: "choice",
              title: form.title,
              description: form.description,
              type: "string",
              options: form.choices.map((choice) => ({
                value: choice.label,
                label: choice.label,
                description: choice.description,
              })),
              custom: false,
            },
          ],
        })
        .pipe(Effect.timeoutOption(NOTICE_TIMEOUT))
      if (Option.isNone(answered) || answered.value.status !== "answered") return
      const raw = answered.value.answer["choice"]
      const url = form.choices.find((choice) => choice.label === (Array.isArray(raw) ? raw[0] : raw))?.url
      if (url) yield* Effect.promise(() => openUrl(url).catch(() => undefined))
    })

    yield* ctx.session.hook(
      "http.response",
      (event) =>
        Effect.gen(function* () {
          const response = event.response
          const notice = response.ok
            ? noticeFromHeaders(response.headers)
            : response.status === 402
              ? noticeFromRefusal(402, yield* Effect.promise(() => response.clone().text()), String(event.model.id))
              : undefined
          if (!notice) return
          const key = `${event.sessionID}:${notice.kind}`
          if (shown.has(key) || (notice.kind === "low" && (lowShown || shown.has(`${event.sessionID}:free-tier`))))
            return
          const session = yield* ctx.session.get({ sessionID: event.sessionID })
          if (session.parentID !== undefined) return
          remember(shown, key)
          if (notice.kind === "low") lowShown = true
          // Shown in the background: the reply goes on while the developer reads it.
          yield* FiberMap.run(
            pending,
            key,
            show(event.sessionID, notice, planOffer(response.headers)).pipe(
              Effect.catchCause((cause) => Effect.logDebug("credits notice skipped", { cause })),
            ),
          )
        }).pipe(Effect.catchCause((cause) => Effect.logDebug("credits notice check failed", { cause }))),
      { providerID: Provider.ID.make(PROVIDER_ID) },
    )
  }),
})
