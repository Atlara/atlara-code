// ATLARA dev check, against a running `opencode serve` whose model is atlara/dev/stand-in-model.mjs
// (it answers every request with a four-step plan, enough for challenge mode's default level):
//   1. A question ("... tell me your understanding") gets its answer and no approval form.
//   2. A change request is challenged; dismissing the question still offers the plan, with
//      "Apply, and stop challenging me here".
// Use a fresh project directory: "stop challenging me here" is remembered per project.
// Usage: bun atlara/dev/questions-e2e.ts <server-url> <project-dir> [password]
import { OpenCode } from "@opencode/client/promise"

const [url, directory, password] = process.argv.slice(2)
if (!url || !directory) throw new Error("usage: questions-e2e.ts <server-url> <project-dir> [password]")
const headers: Record<string, string> = password
  ? { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` }
  : {}
const client = OpenCode.make({ baseUrl: url, headers })

const wait = async <T>(label: string, check: () => Promise<T | undefined>, seconds = 120): Promise<T> => {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    const value = await check()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`timed out waiting for ${label}`)
}
// Like the app, name the agent when creating the session: then OpenCode queues its Plan mode note
// with the session. Without it the note is added during the first request, and OpenCode answers it
// with an extra model turn after the plan (so the last reply is no longer the plan).
const open = () => client.session.create({ location: { directory }, agent: "plan" as never })
const formOf = (sessionID: string, kind: string) =>
  wait(`a ${kind} form`, async () =>
    (await client.session.form.list({ sessionID })).find((item) => item.metadata?.kind === kind),
  )

// 1. A question: the reply is laid out as a plan, but nothing is offered.
const asked = await open()
await client.session.prompt({ sessionID: asked.id, text: "read todo.js and tell me your understanding" })
await wait("the reply", async () => {
  const messages = await client.session.context({ sessionID: asked.id })
  return messages.some((message) => message.type === "assistant") ? true : undefined
})
await new Promise((resolve) => setTimeout(resolve, 5000))
const forms = await client.session.form.list({ sessionID: asked.id })
console.log("question request, forms:", forms.length)
if (forms.length > 0) throw new Error(`expected no form after a question, got ${forms.map((f) => f.metadata?.kind)}`)

// 2. A change request: challenged; dismiss the question.
const change = await open()
await client.session.prompt({ sessionID: change.id, text: "remaining() in todo.js returns the wrong number. Fix it." })
const question = await formOf(change.id, "question")
console.log("challenge asked; dismissing it")
await client.session.form.cancel({ sessionID: change.id, formID: question.id })
const approval = await formOf(change.id, "atlara.plan-approval")
const options = approval.fields[0]?.options?.map((o) => o.label) ?? []
console.log("approval after dismissing:", options.join(" / "))
if (!options.includes("Apply, and stop challenging me here")) throw new Error("expected the stop-challenging option")
console.log("OK")
process.exit(0)
