export * as AtlaraCloudSignIn from "./atlara-cloud-sign-in.js"

// ATLARA: "Connect in browser" for Atlara Cloud, so a developer does not have to create and paste an API key.
// OAuth authorization code with PKCE and a loopback redirect: the developer presses Continue on cloud.atlara.ai,
// the browser comes back to a port opened only for this attempt with a one-time code, and that code plus the
// verifier buy a new API key of Atlara Code's own (listed, limited and revocable on the account's API Keys
// page). The addresses are fixed: no project or config can point the sign-in elsewhere. The code, verifier and
// key are never logged or put into a message.

import { Credential } from "@opencode/schema/credential"
import { Integration } from "@opencode/schema/integration"
import { Deferred, Effect, Option, Schema } from "effect"
import { createHash, randomBytes } from "node:crypto"
import type { ServerResponse } from "node:http"
import { hostname } from "node:os"
import { AtlaraComputerID } from "./atlara-computer-id.js"

export const METHOD_ID = Integration.MethodID.make("browser")
export const METHOD = { id: METHOD_ID, type: "oauth" as const, label: "Connect in browser" }
export const ENDPOINTS = {
  page: "https://cloud.atlara.ai/connect/app",
  token: "https://cloud.atlara.ai/agent/v1/app-connect/token",
}
const CLIENT_ID = "atlara-code"

const Token = Schema.Struct({
  api_key: Schema.String.check(Schema.isPattern(/^\S+$/)),
  workspace: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  /** Free starter credits for connecting the first time: "added", or "held" until a few questions are answered. */
  free_credits: Schema.optional(Schema.String),
})
const Refusal = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) })

/** Whether a workspace is only named after its owner, as one made by signing up alone is: "Ann Lee", "ann.lee's workspace". */
function isOwn(workspace: string, owner: readonly string[]) {
  const name = workspace.toLowerCase().replace(/['’]s workspace$/, "")
  return owner
    .map((item) => item.toLowerCase())
    .some((item) => item !== "" && (name === item || name === item.replace(/@.*$/, "")))
}

/** Who is connected: the person's name (else their email) and the workspace, e.g. "Sachin Garg · Saara". */
export function who(credential: Credential.OAuth) {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")
  const person = text(credential.metadata?.name) || text(credential.metadata?.email)
  const named = text(credential.metadata?.workspace)
  const workspace = person && isOwn(named, [person, text(credential.metadata?.email)]) ? "Personal workspace" : named
  return { person, workspace, text: [person, workspace].filter(Boolean).join(" · ") }
}

/** The connection's name: who is connected, or just the workspace for a connection made before names were kept. */
export function label(credential: Credential.OAuth) {
  return who(credential).text || undefined
}

export const authorize = (endpoints = ENDPOINTS) =>
  Effect.gen(function* () {
    const verifier = randomBytes(32).toString("base64url")
    const state = randomBytes(32).toString("base64url")
    const answer = yield* Deferred.make<{ code: string; response: ServerResponse }, Error>()
    const { createServer } = yield* Effect.promise(() => import("node:http"))
    const { EventEmitter } = yield* Effect.promise(() => import("node:events"))
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      // Anything on this computer can reach the port: a request without this attempt's state is ignored, so it
      // cannot end the wait.
      if (request.method !== "GET" || url.pathname !== "/callback" || url.searchParams.get("state") !== state)
        return void response.writeHead(404).end()
      const code = url.searchParams.get("code")
      if (!code) {
        const reason =
          url.searchParams.get("error") === "access_denied"
            ? "You did not allow the connection."
            : "Atlara Cloud sent no sign-in code."
        // The page first: failing the attempt closes the port and its connections.
        return void show(response, 400, "Not connected", "Go back to Atlara Code to try again.").then(() =>
          Effect.runSync(Deferred.fail(answer, new Error(reason))),
        )
      }
      if (!Effect.runSync(Deferred.succeed(answer, { code, response }))) response.writeHead(409).end()
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        server.close()
        server.closeAllConnections()
      }),
    )
    yield* Effect.tryPromise(() => EventEmitter.once(server.listen(0, "127.0.0.1"), "listening"))
    const address = server.address()
    if (!address || typeof address === "string") return yield* Effect.fail(new Error("No port for the sign-in"))
    const redirect = `http://127.0.0.1:${address.port}/callback`
    return {
      mode: "auto" as const,
      url: `${endpoints.page}?${new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: redirect,
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        computer: hostname().slice(0, 40),
      }).toString()}`,
      instructions: "Finish signing in in your browser. Atlara Code continues on its own.",
      callback: Effect.gen(function* () {
        const reply = yield* Deferred.await(answer)
        const computer = yield* Effect.promise(() => AtlaraComputerID.get())
        return yield* exchange(endpoints.token, {
          client_id: CLIENT_ID,
          code: reply.code,
          code_verifier: verifier,
          redirect_uri: redirect,
          ...(computer ? { computer_id: computer } : {}),
        }).pipe(
          Effect.tap(({ freeCredits }) =>
            Effect.promise(() => show(reply.response, 200, "Connected", connectedText(freeCredits))),
          ),
          Effect.map(({ credential }) => credential),
          Effect.tapError(() =>
            Effect.promise(() => show(reply.response, 400, "Not connected", "Go back to Atlara Code to see why.")),
          ),
          // Bun's server.closeAllConnections() leaves an unanswered callback response pending.
          Effect.onInterrupt(() => Effect.sync(() => reply.response.destroy())),
        )
      }),
    }
  })

function exchange(url: string, body: Record<string, string>) {
  return Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          // A redirect would send the code and verifier somewhere else.
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        }),
      catch: () => new Error("Couldn't reach Atlara Cloud to finish the sign-in."),
    })
    const payload: unknown = yield* Effect.promise(() => response.json().catch(() => undefined))
    if (!response.ok) {
      const refusal = Option.getOrUndefined(Schema.decodeUnknownOption(Refusal)(payload))
      return yield* Effect.fail(
        new Error(refusal?.error.message ?? `Atlara Cloud sign-in failed (${response.status}).`),
      )
    }
    const token = Option.getOrUndefined(Schema.decodeUnknownOption(Token)(payload))
    if (!token) return yield* Effect.fail(new Error("Atlara Cloud sent an unexpected reply to the sign-in."))
    // expires 0: the key has no end. It works until it is revoked, up to its monthly limit.
    const credential = Credential.OAuth.make({
      type: "oauth",
      methodID: METHOD_ID,
      access: token.api_key,
      refresh: "",
      expires: 0,
      ...(token.workspace || token.email || token.name
        ? {
            metadata: {
              ...(token.workspace ? { workspace: token.workspace } : {}),
              ...(token.email ? { email: token.email } : {}),
              ...(token.name ? { name: token.name } : {}),
            },
          }
        : {}),
    })
    return { credential, freeCredits: token.free_credits }
  })
}

/** What the browser says once connected. Fixed text for each answer, so nothing from the reply reaches the page. */
export function connectedText(freeCredits: string | undefined) {
  if (freeCredits === "added")
    return "Free starter credits were added to your account. Go back to Atlara Code. You can close this."
  if (freeCredits === "held")
    return 'Your free starter credits are waiting: <a href="https://cloud.atlara.ai/enterprise">answer a few questions</a> to get them, then go back to Atlara Code.'
  return "Go back to Atlara Code. You can close this."
}

// The page the browser is left on. Only fixed text: nothing from the address or the server's reply.
function show(response: ServerResponse, status: number, title: string, text: string) {
  return new Promise<void>((resolve) => {
    // The tab may be gone already: the sign-in must not wait for it.
    const giveUp = setTimeout(resolve, 2_000)
    response
      .writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        Connection: "close",
      })
      .end(
        `<!doctype html><meta charset="utf-8"><title>Atlara Code</title><body style="font-family:system-ui,sans-serif;max-width:28rem;margin:20vh auto;padding:0 1rem;text-align:center"><h1>${title}</h1><p>${text}</p>`,
        () => {
          clearTimeout(giveUp)
          resolve()
        },
      )
  })
}
