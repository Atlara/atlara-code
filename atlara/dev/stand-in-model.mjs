// A stand-in model for trying the agent's flow without a real model (run-local -StandIn).
// OpenAI-compatible, on 127.0.0.1:<port> (default 27801). It never edits anything:
//   - a request in Plan mode           -> a four-step plan (big enough for challenge mode)
//   - the challenge-mode note          -> one question through the question tool
//   - the answer to that question      -> one line of feedback
//   - "the plan above is approved"     -> a reply saying what a real model would do now
// Usage: node atlara/dev/stand-in-model.mjs [port]
import http from "node:http"

const port = Number(process.argv[2] ?? 27801)
let calls = 0

const chunk = (delta, finish = null) => ({
  id: "stand-in",
  object: "chat.completion.chunk",
  created: 0,
  model: "stand-in",
  choices: [{ index: 0, delta, finish_reason: finish }],
})
const usage = {
  id: "stand-in",
  object: "chat.completion.chunk",
  created: 0,
  model: "stand-in",
  choices: [],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
}
const sse = (res, chunks) => {
  res.writeHead(200, { "content-type": "text/event-stream" })
  for (const item of chunks) res.write(`data: ${JSON.stringify(item)}\n\n`)
  res.end("data: [DONE]\n\n")
}
const text = (res, content) => sse(res, [chunk({ role: "assistant", content }), chunk({}, "stop"), usage])
const call = (res, name, args) =>
  sse(res, [
    chunk({
      role: "assistant",
      tool_calls: [{ index: 0, id: `call_${++calls}`, type: "function", function: { name, arguments: JSON.stringify(args) } }],
    }),
    chunk({}, "tool_calls"),
    usage,
  ])
const contentOf = (message) =>
  typeof message.content === "string"
    ? message.content
    : (message.content ?? []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n")

http
  .createServer((req, res) => {
    const body = []
    req.on("data", (part) => body.push(part))
    req.on("end", () => {
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" })
        return res.end(JSON.stringify({ object: "list", data: [{ id: "stand-in", object: "model" }] }))
      }
      let request
      try {
        request = JSON.parse(Buffer.concat(body).toString("utf8"))
      } catch {
        res.writeHead(400)
        return res.end()
      }
      const messages = request.messages ?? []
      const last = messages.at(-1)
      // Everything said since the model last spoke: the app adds its notes (the challenge note,
      // reminders) as user messages next to the developer's own.
      const since = messages
        .slice(messages.findLastIndex((message) => message.role === "assistant") + 1)
        .filter((message) => message.role === "user")
        .map(contentOf)
      const userText = since.join("\n")
      const developer = since.findLast((content) => !content.trimStart().startsWith("<"))
      if (!request.tools) return text(res, "Stand-in session")
      if (last?.role === "tool") {
        const asked = messages.findLast((message) => message.role === "assistant")?.tool_calls?.[0]?.function?.name
        if (asked === "question")
          return text(res, "Stand-in feedback: a real model would say here whether your answer was right, and why.")
        return text(res, "Done.")
      }
      if (userText.includes("[Atlara challenge mode]"))
        return call(res, "question", {
          questions: [
            {
              question: "Stand-in question: which step of this plan is most likely to break something?",
              header: "Quick check",
              options: [
                { label: "Step 2", description: "The change itself" },
                { label: "Step 3", description: "Updating the callers" },
                { label: "Step 4", description: "The tests" },
              ],
            },
          ],
        })
      if (userText.includes("The plan above is approved"))
        return text(
          res,
          "Stand-in model in Build mode: a real model would now implement the plan and edit files. Nothing was changed.",
        )
      // A turn with only the app's notes and no new developer message is not a new request.
      if (developer === undefined) return text(res, "Noted.")
      const request_ = (developer ?? "").trim().split("\n")[0].slice(0, 120) || "your request"
      return text(
        res,
        [
          `Stand-in plan for: ${request_}`,
          "",
          "1. Read the files involved and note how they work today.",
          "2. Make the change in the main file.",
          "3. Update the code that calls it.",
          "4. Add or update a test that covers the change.",
          "",
          "(This is the stand-in model: it writes the same plan for any request.)",
        ].join("\n"),
      )
    })
  })
  .listen(port, "127.0.0.1", () => console.log(`stand-in model on http://127.0.0.1:${port}/v1`))
