// ATLARA: Cursor rules parsing and rendering.
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Glob } from "@opencode/util/glob"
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

test("a rule's folder comes from where its .cursor/rules folder sits", () => {
  expect(Rules.scopeOf(".cursor/rules/style.mdc")).toBe("")
  expect(Rules.scopeOf(".cursor/rules/team/style.mdc")).toBe("")
  expect(Rules.scopeOf("packages/web/.cursor/rules/ui.mdc")).toBe("packages/web")
  expect(Rules.parseMdc("packages/web/.cursor/rules/ui.mdc", "Text.").scope).toBe("packages/web")
  expect(Rules.parseMdc(".cursor/rules/ui.mdc", "Text.")).not.toHaveProperty("scope")
})

test("nested rules are scoped to their folder and never inlined", () => {
  const text = Rules.renderRules([
    Rules.parseMdc(".cursor/rules/style.mdc", "---\nalwaysApply: true\n---\nUse tabs."),
    Rules.parseMdc("packages/web/.cursor/rules/ui.mdc", "---\nalwaysApply: true\n---\nUse the design system."),
    Rules.parseMdc("packages/web/.cursor/rules/css.mdc", "---\nglobs: ./src/**/*.css, *.scss\n---\nNo !important."),
    Rules.parseMdc("services/api/.cursor/rules/db.mdc", "---\ndescription: Database conventions\n---\nUse migrations."),
    Rules.parseMdc("services/api/.cursor/rules/notes.mdc", "Rarely used."),
  ])!
  expect(text).toContain("Cursor rule .cursor/rules/style.mdc (always applies):\nUse tabs.")
  expect(text).not.toContain("Use the design system.")
  expect(text).toContain("- packages/web/.cursor/rules/ui.mdc (applies to all work in packages/web/)")
  expect(text).toContain(
    "- packages/web/.cursor/rules/css.mdc (applies when working on files matching packages/web/src/**/*.css, packages/web/*.scss)",
  )
  expect(text).toContain(
    "- services/api/.cursor/rules/db.mdc: Database conventions (read it when it is relevant to work in services/api/)",
  )
  expect(text).toContain(
    "- services/api/.cursor/rules/notes.mdc (read it only when the developer mentions it, for work in services/api/)",
  )
})

test("an empty nested always-apply rule is left out", () => {
  expect(Rules.renderRules([Rules.parseMdc("app/.cursor/rules/empty.mdc", "---\nalwaysApply: true\n---\n")])).toBeUndefined()
})

test("nested rules are never searched for in a home folder, above it, or across a whole drive", () => {
  const home = path.resolve(os.homedir())
  expect(Rules.searchNested(home, home)).toBe(false)
  expect(Rules.searchNested(path.dirname(home), home)).toBe(false)
  expect(Rules.searchNested(path.parse(home).root, home)).toBe(false)
  expect(Rules.searchNested(path.join(home, "code", "app"), home)).toBe(true)
  expect(Rules.searchNested(path.join(path.parse(home).root, "srv", "app"), home)).toBe(true)
  expect(Rules.searchNested(path.join(home, "code"), undefined)).toBe(true)
})

test("the scan honours maxDepth and an aborted signal", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cursor-rules-depth-"))
  try {
    const deep = path.join(root, "a", "b", "c", "d", ".cursor", "rules")
    await fs.mkdir(deep, { recursive: true })
    await fs.writeFile(path.join(deep, "x.mdc"), "---\nalwaysApply: true\n---\nbody")
    const options = { cwd: root, include: "file" as const, dot: true }
    expect(await Glob.scan("**/.cursor/rules/**/*.mdc", options)).toHaveLength(1)
    expect(await Glob.scan("**/.cursor/rules/**/*.mdc", { ...options, maxDepth: 3 })).toHaveLength(0)
    const aborted = AbortSignal.abort()
    await expect(Glob.scan("**/*.mdc", { ...options, signal: aborted })).rejects.toBeDefined()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("the nested search finds rules below the root, skips dependencies and stops at its depth and time limits", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cursor-rules-nested-"))
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "cursor-rules-outside-"))
  const rule = async (...folder: string[]) => {
    const directory = path.join(root, ...folder)
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(directory, "x.mdc"), "body")
    return path.join(directory, "x.mdc")
  }
  const folders = (count: number) => Array.from({ length: count }, (_, index) => `d${index}`)
  try {
    const expected = [
      await rule("web", ".cursor", "rules"),
      await rule("web", ".cursor", "rules", "team"),
      await rule(...folders(Rules.NESTED_MAX_DEPTH), ".cursor", "rules"),
    ]
    await rule(".cursor", "rules")
    await rule("node_modules", "pkg", ".cursor", "rules")
    await rule("web", ".cursor", "other")
    await rule(...folders(Rules.NESTED_MAX_DEPTH + 1), ".cursor", "rules")
    await rule(...folders(Rules.NESTED_MAX_DEPTH), ".cursor", "rules", "too-deep")
    await fs.writeFile(path.join(root, "web", ".cursor", "rules", "notes.txt"), "not a rule")
    // Links are left alone, wherever they sit: they can point outside the project. A junction needs no rights on Windows.
    await fs.writeFile(path.join(outside, "outside.mdc"), "body")
    await fs.mkdir(path.join(root, "linked", ".cursor"), { recursive: true })
    await fs.symlink(outside, path.join(root, "linked", ".cursor", "rules"), "junction")
    await fs.symlink(outside, path.join(root, "web", ".cursor", "rules", "link"), "junction")

    expect((await Rules.findNested(root, { budgetMs: 60_000 })).toSorted()).toEqual(expected.toSorted())
    expect(await Rules.findNested(root, { budgetMs: 0 })).toEqual([])
    expect(await Rules.findNested(root, { budgetMs: 60_000, signal: AbortSignal.abort() })).toEqual([])
  } finally {
    await fs.rm(outside, { recursive: true, force: true })
    await fs.rm(root, { recursive: true, force: true })
  }
})
