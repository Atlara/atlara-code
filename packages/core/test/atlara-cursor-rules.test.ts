// ATLARA: Cursor rules parsing and rendering.
import { expect, test } from "bun:test"
import { AtlaraCursorRulesPlugin as Rules } from "@opencode/core/plugin/atlara-cursor-rules"

test("parses the four kinds of .mdc rule", () => {
  const always = Rules.parseMdc("a.mdc", "---\ndescription: House style\nalwaysApply: true\n---\nUse tabs.\n")
  expect(always).toEqual({ path: "a.mdc", description: "House style", globs: [], alwaysApply: true, body: "Use tabs." })

  const auto = Rules.parseMdc("b.mdc", '---\nglobs: "src/**/*.ts, tests/**/*.ts"\nalwaysApply: false\n---\nPrefer zod.')
  expect(auto.globs).toEqual(["src/**/*.ts", "tests/**/*.ts"])
  expect(auto.alwaysApply).toBe(false)

  const listed = Rules.parseMdc("c.mdc", "---\nglobs:\n  - '*.sql'\n  - migrations/**\n---\nNo DROP.")
  expect(listed.globs).toEqual(["*.sql", "migrations/**"])

  const manual = Rules.parseMdc("d.mdc", "Just text, no frontmatter.")
  expect(manual).toEqual({ path: "d.mdc", globs: [], alwaysApply: false, body: "Just text, no frontmatter." })
})

test("handles Windows line endings, a BOM and bracketed glob lists", () => {
  const rule = Rules.parseMdc("e.mdc", '﻿---\r\nglobs: ["*.tsx", "*.css"]\r\ndescription: "UI"\r\n---\r\nKeep it small.')
  expect(rule.globs).toEqual(["*.tsx", "*.css"])
  expect(rule.description).toBe("UI")
  expect(rule.body).toBe("Keep it small.")
})

test("frontmatter edges: no trailing newline, empty block, dash lines under another key", () => {
  expect(Rules.parseMdc("f.mdc", "---\nalwaysApply: true\n---").alwaysApply).toBe(true)
  expect(Rules.parseMdc("g.mdc", "---\n---\nBody only.")).toEqual({
    path: "g.mdc",
    globs: [],
    alwaysApply: false,
    body: "Body only.",
  })
  const rule = Rules.parseMdc("h.mdc", "---\nglobs:\n  - '*.sql'\ndescription:\n  - not a glob\n---\nText.")
  expect(rule.globs).toEqual(["*.sql"])
})

test("always rules are inlined; the rest become a short index", () => {
  const text = Rules.renderRules([
    Rules.parseMdc(".cursor/rules/style.mdc", "---\nalwaysApply: true\n---\nUse tabs."),
    Rules.parseMdc(".cursor/rules/sql.mdc", "---\nglobs: *.sql\n---\nNever DROP a column."),
    Rules.parseMdc(".cursor/rules/release.mdc", "---\ndescription: How we cut a release\n---\nSteps..."),
    Rules.parseMdc(".cursor/rules/old.mdc", "Rarely used."),
  ])!
  expect(text).toContain("Cursor rule .cursor/rules/style.mdc (always applies):\nUse tabs.")
  expect(text).toContain("- .cursor/rules/sql.mdc (applies when working on files matching *.sql)")
  expect(text).toContain("- .cursor/rules/release.mdc: How we cut a release (read it when it is relevant to the task)")
  expect(text).toContain("- .cursor/rules/old.mdc (read it only when the developer mentions it)")
  expect(text).not.toContain("Never DROP a column.")
})

test("no rules, no text", () => {
  expect(Rules.renderRules([])).toBeUndefined()
})
