// ATLARA dev check: drives a running `opencode serve` (started with ATLARA_CHALLENGE=mentor)
// through plan -> challenge question -> approval -> "Apply, and stop challenging me here",
// then confirms a second session in the same project goes straight to approval.
// Usage: bun atlara/dev/challenge-e2e.ts <server-url> <project-dir> [password]
import { OpenCode } from "@opencode/client/promise"

const [url, directory, password] = process.argv.slice(2)
if (!url || !directory) throw new Error("usage: challenge-e2e.ts <server-url> <project-dir> [password]")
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
const formOf = (sessionID: string, kind: string) =>
  wait(`a ${kind} form`, async () =>
    (await client.session.form.list({ sessionID })).find((item) => item.metadata?.kind === kind),
  )
const task = "remaining() in todo.js returns the wrong number. Fix it."

// Session 1: challenged (mentor level).
const first = await client.session.create({ location: { directory }, agent: "plan" as never })
await client.session.prompt({ sessionID: first.id, text: task })
const question = await formOf(first.id, "question")
console.log("challenge:", question.fields[0]?.description, "->", question.fields[0]?.options?.map((o) => o.label).join(" / "))
await client.session.form.reply({ sessionID: first.id, formID: question.id, answer: { q0: "Done items" } })

const approval = await formOf(first.id, "atlara.plan-approval")
const options = approval.fields[0]?.options?.map((o) => o.label) ?? []
console.log("approval options:", options.join(" / "))
if (!options.includes("Apply, and stop challenging me here")) throw new Error("expected the stop-challenging option")
await client.session.form.reply({
  sessionID: first.id,
  formID: approval.id,
  answer: { choice: "Apply, and stop challenging me here" },
})
await wait("the switch to Build", async () =>
  (await client.session.get({ sessionID: first.id })).agent === "build" ? true : undefined,
)
console.log("session 1 applied in Build")

// Session 2, same project: the developer opted out, so no challenge.
const second = await client.session.create({ location: { directory }, agent: "plan" as never })
await client.session.prompt({ sessionID: second.id, text: task })
const direct = await wait("the next form in session 2", async () =>
  (await client.session.form.list({ sessionID: second.id }))[0],
)
console.log("session 2 first form:", direct.metadata?.kind)
if (direct.metadata?.kind !== "atlara.plan-approval") throw new Error("expected approval without a challenge")
console.log("OK")
process.exit(0)
