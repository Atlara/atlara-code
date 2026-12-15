import { describe, expect, test } from "bun:test"
import { DateTime } from "effect"
import type { SessionMessage } from "@opencode/schema/session-message"
import { keep, MAX_KEPT, MAX_PER_TURN, turnRequests, type Request } from "../src/plugin/atlara-feedback"

const at = (ms: number) => DateTime.makeUnsafe(ms)
const user = (id: string, ms: number) => ({ id, type: "user", text: "", time: { created: at(ms) } })
const reply = (id: string, ms: number) => ({ id, type: "assistant", time: { created: at(ms) } })

// Two turns: the first made two requests (a tool call and the answer), the second one.
const messages = [
  user("u1", 1_000),
  reply("a1", 1_100),
  reply("a2", 2_000),
  user("u2", 5_000),
  reply("a3", 5_100),
] as unknown as SessionMessage.Info[]
const requests: Request[] = [
  ["job-1", 1_050],
  ["job-2", 1_900],
  ["job-3", 5_050],
]

describe("turnRequests", () => {
  test("a turn's requests, by any reply of the turn", () => {
    expect(turnRequests(messages, "a2", requests)).toEqual(["job-1", "job-2"])
    expect(turnRequests(messages, "a1", requests)).toEqual(["job-1", "job-2"])
    expect(turnRequests(messages, "a3", requests)).toEqual(["job-3"])
  })

  test("nothing for a user message or an unknown id", () => {
    expect(turnRequests(messages, "u1", requests)).toBeUndefined()
    expect(turnRequests(messages, "missing", requests)).toBeUndefined()
  })

  test("a runaway turn sends at most MAX_PER_TURN ratings, the latest", () => {
    const many: Request[] = Array.from({ length: MAX_PER_TURN + 5 }, (_, index) => [`job-${index}`, 5_100 + index])
    const ids = turnRequests(messages, "a3", many)!
    expect(ids).toHaveLength(MAX_PER_TURN)
    expect(ids.at(-1)).toBe(`job-${MAX_PER_TURN + 4}`)
  })
})

describe("keep", () => {
  test("drops the oldest past MAX_KEPT", () => {
    let kept: Request[] = []
    for (let index = 0; index < MAX_KEPT + 3; index++) kept = keep(kept, [`job-${index}`, index])
    expect(kept).toHaveLength(MAX_KEPT)
    expect(kept[0]![0]).toBe("job-3")
  })
})
