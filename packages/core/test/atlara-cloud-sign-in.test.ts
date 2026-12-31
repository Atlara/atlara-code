// ATLARA: "Connect in browser" for Atlara Cloud, against a local stand-in for the token address.
import { expect, test } from "bun:test"
import { Effect, Exit } from "effect"
import { createHash } from "node:crypto"
import { AtlaraCloudSignIn as SignIn } from "@opencode/core/plugin/atlara-cloud-sign-in"

// Runs one attempt; `browser` plays the page the developer is sent to.
async function attempt(reply: () => Response, browser: (callback: string, state: string) => Promise<unknown>) {
  const bodies: Record<string, string>[] = []
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      bodies.push((await request.json()) as Record<string, string>)
      return reply()
    },
  })
  const endpoints = { page: "https://example.test/connect/app", token: `http://127.0.0.1:${server.port}/token` }
  let page = new URL(endpoints.page)
  const exit = await Effect.runPromiseExit(
    Effect.scoped(
      Effect.gen(function* () {
        const authorization = yield* SignIn.authorize(endpoints)
        page = new URL(authorization.url)
        const visit = browser(page.searchParams.get("redirect_uri")!, page.searchParams.get("state")!)
        const credential = yield* authorization.callback
        yield* Effect.promise(() => visit)
        return credential
      }),
    ),
  )
  return { exit, page, bodies }
}

const issued = () => Response.json({ api_key: "sk-ng-test-key", workspace: "Example Workspace" })

test("asks for Allow on the Atlara page and swaps the code for its own key", async () => {
  let shown = ""
  const result = await attempt(issued, async (callback, state) => {
    shown = await (await fetch(`${callback}?code=one-time-code&state=${state}`)).text()
  })
  expect(Exit.isSuccess(result.exit)).toBe(true)
  if (!Exit.isSuccess(result.exit)) return
  expect(result.exit.value.access).toBe("sk-ng-test-key")
  expect(SignIn.label(result.exit.value)).toBe("Example Workspace")
  expect(result.page.searchParams.get("client_id")).toBe("atlara-code")
  expect(result.page.searchParams.get("code_challenge_method")).toBe("S256")
  expect(result.page.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  expect(result.page.searchParams.has("spend_limit_usd")).toBe(false)
  expect(result.bodies).toHaveLength(1)
  expect(result.bodies[0].code).toBe("one-time-code")
  expect(result.bodies[0].redirect_uri).toBe(result.page.searchParams.get("redirect_uri")!)
  expect(createHash("sha256").update(result.bodies[0].code_verifier).digest("base64url")).toBe(
    result.page.searchParams.get("code_challenge")!,
  )
  expect(shown).toContain("Connected")
  expect(shown).not.toContain("sk-ng-test-key")
})

test("says so in the browser when connecting came with free credits", async () => {
  const shown = async (free_credits?: string) => {
    let text = ""
    const result = await attempt(
      () => Response.json({ api_key: "sk-ng-test-key", free_credits }),
      async (callback, state) => void (text = await (await fetch(`${callback}?code=c&state=${state}`)).text()),
    )
    expect(Exit.isSuccess(result.exit)).toBe(true)
    // A one-way code, or nothing on a system that gives no machine id.
    if (result.bodies[0].computer_id !== undefined) expect(result.bodies[0].computer_id).toMatch(/^[0-9a-f]{64}$/)
    expect(result.page.search).not.toContain("computer_id")
    return text
  }
  expect(await shown("added")).toContain("credits were added")
  expect(await shown("held")).toContain("answer a few questions")
  expect(await shown("")).not.toContain("credits")
  expect(await shown("<b>other</b>")).not.toContain("other")
})

test("ignores a callback without this attempt's state", async () => {
  let stray = 0
  const result = await attempt(issued, async (callback, state) => {
    stray = (await fetch(`${callback}?code=someone-elses&state=wrong`)).status
    await fetch(`${callback}?code=one-time-code&state=${state}`)
  })
  expect(stray).toBe(404)
  expect(Exit.isSuccess(result.exit)).toBe(true)
  expect(result.bodies.map((body) => body.code)).toEqual(["one-time-code"])
})

test("stops without asking for a key when the developer does not allow it", async () => {
  const result = await attempt(issued, (callback, state) => fetch(`${callback}?error=access_denied&state=${state}`))
  expect(Exit.isFailure(result.exit)).toBe(true)
  expect(String(Exit.isFailure(result.exit) && result.exit.cause)).toContain("You did not allow the connection.")
  expect(result.bodies).toHaveLength(0)
})

test("shows Atlara's reason when the code is refused", async () => {
  const result = await attempt(
    () => Response.json({ error: { code: "invalid_grant", message: "This sign-in has expired." } }, { status: 400 }),
    (callback, state) => fetch(`${callback}?code=old&state=${state}`),
  )
  expect(String(Exit.isFailure(result.exit) && result.exit.cause)).toContain("This sign-in has expired.")
})

test("names the person next to the workspace, falling back to their email", async () => {
  const named = await attempt(
    () => Response.json({ api_key: "sk-ng-test-key", workspace: "Saara", email: "a@b.co", name: "Sachin Garg" }),
    async (callback, state) => void (await fetch(`${callback}?code=c&state=${state}`)),
  )
  expect(Exit.isSuccess(named.exit)).toBe(true)
  if (Exit.isSuccess(named.exit)) expect(SignIn.label(named.exit.value)).toBe("Sachin Garg · Saara")
  const unnamed = await attempt(
    () => Response.json({ api_key: "sk-ng-test-key", workspace: "Saara", email: "a@b.co" }),
    async (callback, state) => void (await fetch(`${callback}?code=c&state=${state}`)),
  )
  if (Exit.isSuccess(unnamed.exit)) expect(SignIn.label(unnamed.exit.value)).toBe("a@b.co · Saara")
  for (const workspace of ["Ada Lee", "ada.lee's workspace"]) {
    const own = await attempt(
      () => Response.json({ api_key: "sk-ng-test-key", workspace, email: "ada.lee@b.co", name: "Ada Lee" }),
      async (callback, state) => void (await fetch(`${callback}?code=c&state=${state}`)),
    )
    if (Exit.isSuccess(own.exit)) expect(SignIn.label(own.exit.value)).toBe("Ada Lee · Personal workspace")
  }
})
