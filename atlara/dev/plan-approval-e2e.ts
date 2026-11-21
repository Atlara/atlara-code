// ATLARA dev check: drives a running `opencode serve` through plan -> approve -> apply.
// Usage: bun atlara/dev/plan-approval-e2e.ts <server-url> <project-dir> [password]
// Expects the server to use a model that answers the Plan request with a plan (>= 80 chars).
import { OpenCode } from "@opencode/client/promise"

const [url, directory, password] = process.argv.slice(2)
if (!url || !directory) throw new Error("usage: plan-approval-e2e.ts <server-url> <project-dir> [password]")

const headers: Record<string, string> = password
  ? { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` }
  : {}
const client = OpenCode.make({ baseUrl: url, headers })

const wait = async <T>(label: string, check: () => Promise<T | undefined>, seconds = 180): Promise<T> => {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    const value = await check()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`timed out waiting for ${label}`)
}

const session = await client.session.create({ location: { directory }, agent: "plan" as never })
console.log("session", session.id, "agent", session.agent)
// No explicit agent means the configured default (Plan in the local profile). The real proof that
// Plan is in effect is the approval form below: the plugin only asks under the effective Plan agent.
if (session.agent !== undefined && session.agent !== "plan") throw new Error(`expected Plan, got ${session.agent}`)

await client.session.prompt({ sessionID: session.id, text: "remaining() in todo.js returns the wrong number. Fix it." })

const form = await wait("the plan approval form", async () => {
  const forms = await client.session.form.list({ sessionID: session.id })
  return forms.find((item) => item.metadata?.kind === "atlara.plan-approval")
})
console.log("form", form.title, "->", form.fields.map((field) => field.title).join(", "))

await client.session.form.reply({ sessionID: session.id, formID: form.id, answer: { choice: "Apply the plan" } })

const switched = await wait("the switch to Build", async () => {
  const current = await client.session.get({ sessionID: session.id })
  return current.agent === "build" ? current : undefined
})
console.log("agent after approval", switched.agent)
console.log("OK")
process.exit(0)
