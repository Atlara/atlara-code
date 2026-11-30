import { describe, expect, test } from "bun:test"
import profile from "../../../atlara/opencode.local.json"
import { cleanTitle, messageFromTitleRequest, nameFromMessage, remember, titlePrompt } from "../src/plugin/atlara-titles"

test("tracked sessions are capped, oldest forgotten first", () => {
  const set = new Set<string>()
  for (const key of ["a", "b", "c", "d"]) remember(set, key, 3)
  expect([...set]).toEqual(["b", "c", "d"])
  remember(set, "b", 3)
  expect([...set]).toEqual(["c", "d", "b"])
})

describe("Atlara session names", () => {
  test("titles are switched on in the Atlara profile", () => {
    expect((profile as { agent?: { title?: { disable?: boolean } } }).agent?.title?.disable).toBeUndefined()
  })

  test("a name from the first message: first meaningful line, cut at a word", () => {
    expect(nameFromMessage("Fix the login bug")).toBe("Fix the login bug")
    expect(nameFromMessage("\n\n## Context\nmore")).toBe("Context")
    expect(nameFromMessage("```ts\nconst x = 1\n```\nWhy does this fail?")).toBe("Why does this fail?")
    const long =
      "In our shopify app when we choose the yearly plan it lands in stripe but the monthly plan lands in shopify checkout"
    const name = nameFromMessage(long)
    expect(name.length).toBeLessThanOrEqual(60)
    expect(name.endsWith("…")).toBe(true)
    expect(long.startsWith(name.slice(0, -1))).toBe(true)
    expect(nameFromMessage("   ")).toBe("")
  })

  test("a model's title is cleaned to one plain line", () => {
    expect(cleanTitle("Yearly plan checkout routing")).toBe("Yearly plan checkout routing")
    expect(cleanTitle('"Fix login redirect."')).toBe("Fix login redirect")
    expect(cleanTitle("Title: Dark mode toggle\nextra")).toBe("Dark mode toggle")
    expect(cleanTitle("<think>the user wants a title</think>\n\nAdd CSV export")).toBe("Add CSV export")
    expect(cleanTitle("   \n")).toBeUndefined()
  })

  test("the title request carries the message, cut to a bound", () => {
    const prompt = titlePrompt("x".repeat(5_000))
    expect(prompt).toContain("Reply with only the title")
    expect(prompt.length).toBeLessThan(2_300)
  })

  test("the person's message is read back out of OpenCode's title request", () => {
    const request = "Here is the first message of the conversation:\n\n<message>\nAdd dark mode\n</message>\n\nReply with only the title."
    expect(messageFromTitleRequest(request)).toBe("Add dark mode")
    expect(messageFromTitleRequest("plain text")).toBe("plain text")
  })
})
