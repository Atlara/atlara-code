import { describe, expect, test } from "bun:test"
import { MAX_CHECKS, appliedPlanToCheck, checkPrompt, findChecks } from "../src/plugin/atlara-check-after-apply"
import { APPLY_PROMPT, SWITCH_PROMPT } from "../src/plugin/atlara-plan-approval"

const project = (files: Record<string, string>) => ({ read: async (name: string) => files[name] })
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts })

describe("findChecks", () => {
  test("package.json: type check, lint, then tests, with the project's package manager", async () => {
    expect(
      await findChecks(
        project({ "package.json": pkg({ test: "vitest run", lint: "eslint .", typecheck: "tsc --noEmit" }), "pnpm-lock.yaml": "" }),
      ),
    ).toEqual(["pnpm run typecheck", "pnpm run lint", "pnpm run test"])
    expect(await findChecks(project({ "package.json": pkg({ test: "jest" }), "bun.lock": "" }))).toEqual(["bun run test"])
    expect(await findChecks(project({ "package.json": pkg({ "type-check": "tsc" }) }))).toEqual(["npm run type-check"])
  })

  test("npm's placeholder test script is not a test", async () => {
    expect(
      await findChecks(project({ "package.json": pkg({ test: 'echo "Error: no test specified" && exit 1' }) })),
    ).toEqual([])
  })

  test("Rust, Go and Python projects", async () => {
    expect(await findChecks(project({ "Cargo.toml": "[package]" }))).toEqual(["cargo test"])
    expect(await findChecks(project({ "go.mod": "module x" }))).toEqual(["go vet ./...", "go test ./..."])
    expect(await findChecks(project({ "pyproject.toml": "[tool.pytest.ini_options]" }))).toEqual(["pytest -q"])
    expect(await findChecks(project({ "pyproject.toml": "[project]\nname='x'" }))).toEqual([])
  })

  test("a Makefile test target only when nothing else is known", async () => {
    expect(await findChecks(project({ Makefile: "build:\n\tgo build\ntest:\n\tgo test" }))).toEqual(["make test"])
    expect(await findChecks(project({ Makefile: "test:\n\t./run", "Cargo.toml": "" }))).toEqual(["cargo test"])
  })

  test(`never more than ${MAX_CHECKS} commands`, async () => {
    const checks = await findChecks(
      project({ "package.json": pkg({ typecheck: "tsc", lint: "eslint", test: "vitest" }), "go.mod": "module x" }),
    )
    expect(checks.length).toBe(MAX_CHECKS)
    expect(checks[0]).toBe("npm run typecheck")
  })

  test("broken package.json is ignored", async () => {
    expect(await findChecks(project({ "package.json": "{ not json" }))).toEqual([])
  })
})

describe("checkPrompt", () => {
  test("lists the commands and asks for a plain report without fixing", () => {
    const text = checkPrompt(["npm run lint", "npm test"])
    expect(text).toContain("1. `npm run lint`")
    expect(text).toContain("2. `npm test`")
    expect(text).toContain("what each check showed")
    expect(text).toContain("do not fix anything unless I ask")
  })

  test("with no checks found it runs nothing and still explains the change", () => {
    const text = checkPrompt([])
    expect(text).toContain("do not run anything")
    expect(text).toContain("file by file")
    expect(text).not.toContain("what each check showed")
  })
})

describe("appliedPlanToCheck", () => {
  const user = (id: string, text: string) => ({ id, type: "user", text })
  const reply = (id: string) => ({ id, type: "assistant" })

  test("the turn that implemented an approved plan, once it has finished", () => {
    expect(appliedPlanToCheck([user("u1", "add a counter"), reply("a1"), user("u2", APPLY_PROMPT), reply("a2")])).toBe("u2")
    expect(appliedPlanToCheck([user("u1", "build it"), reply("a1"), user("u2", SWITCH_PROMPT), reply("a2")])).toBe("u2")
  })

  test("not while the apply turn is still the last message, and not for ordinary chat", () => {
    expect(appliedPlanToCheck([user("u2", APPLY_PROMPT)])).toBeUndefined()
    expect(appliedPlanToCheck([user("u1", "fix the bug"), reply("a1")])).toBeUndefined()
    expect(appliedPlanToCheck([user("u2", APPLY_PROMPT), reply("a2"), user("u3", "thanks"), reply("a3")])).toBeUndefined()
  })
})
