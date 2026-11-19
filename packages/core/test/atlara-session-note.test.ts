// ATLARA: the date and environment must stay out of the system prompt so local
// runtimes can reuse the standing prompt (system text + tools) across projects and days.
import { expect, test } from "bun:test"
import { Instructions } from "@opencode/core/instructions/index"
import { SessionModelRequest } from "@opencode/core/session/model-request"

const part = (key: string, text: string): Instructions.Rendered => ({ key: Instructions.Key.make(key), text })

test("date and environment move to the per-session note, everything else stays standing", () => {
  const initial = [
    part("skill/catalog", "skills text"),
    part("core/date", "Today's date: Thu Nov 19 2026"),
    part("core/environment", "<env>Working directory: /a</env>"),
    part("project/agents.md", "project rules"),
  ]
  const { standing, perSession } = SessionModelRequest.splitPerSessionInstructions(initial)
  expect(standing.map((item): string => item.key)).toEqual(["skill/catalog", "project/agents.md"])
  expect(perSession.map((item): string => item.key)).toEqual(["core/date", "core/environment"])
})

test("standing text is identical for two projects on different days", () => {
  const forProject = (dir: string, day: string) =>
    Instructions.join(
      SessionModelRequest.splitPerSessionInstructions([
        part("project/agents.md", "project rules"),
        part("core/date", `Today's date: ${day}`),
        part("core/environment", `<env>Working directory: ${dir}</env>`),
      ]).standing,
    )
  expect(forProject("/a", "Thu Nov 19 2026")).toBe(forProject("/b", "Fri Nov 20 2026"))
})
