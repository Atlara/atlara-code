export * as AtlaraCheckAfterApplyPlugin from "./atlara-check-after-apply.js"

// ATLARA: check the work after an applied plan. When the Build agent finishes the turn that
// implemented an approved plan (the plan-approval plugin's APPLY_PROMPT, or SWITCH_PROMPT after "Switch to
// Build and start"), the app asks it, in one
// visible message, to run the project's own checks (type check, lint, tests, found from the
// project's files, never guessed by the model) and report in plain words what it changed and why,
// what each check showed, and what the developer should look at. Answers "almost right": the
// developer sees what changed and whether the project still passes before moving on.
//
// Once per applied plan, never in a loop (the check turn's own user message is not the apply prompt).
// The agent runs the commands through its ordinary shell tool, so the developer's permission settings
// apply. It does not fix failures unless asked. A project can turn it off with
// `.atlara/config.json` {"checkAfterApply": false}.

import { readFile } from "node:fs/promises"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import { Effect } from "effect"
import { Agent as Agents } from "../agent.js"
import { APPLY_PROMPT, SWITCH_PROMPT } from "./atlara-plan-approval.js"

const build = Agent.ID.make("build")

/** At most this many commands, quickest first: a check should not take longer than the change. */
export const MAX_CHECKS = 3

type ProjectFiles = {
  /** Reads a file at the project root, undefined when it does not exist. */
  readonly read: (name: string) => Promise<string | undefined>
}

const NO_TEST_SCRIPT = /no test specified/i

/** The project's own check commands, quickest first (type check, lint, tests). */
export async function findChecks(files: ProjectFiles): Promise<string[]> {
  const checks: string[] = []
  const pkg = await files.read("package.json")
  if (pkg !== undefined) {
    let scripts: Record<string, unknown> = {}
    try {
      scripts = (JSON.parse(pkg)?.scripts ?? {}) as Record<string, unknown>
    } catch {
      scripts = {}
    }
    const has = (name: string) => typeof scripts[name] === "string" && (scripts[name] as string).trim() !== ""
    const runner = (await files.read("bun.lock")) !== undefined || (await files.read("bun.lockb")) !== undefined
      ? "bun"
      : (await files.read("pnpm-lock.yaml")) !== undefined
        ? "pnpm"
        : (await files.read("yarn.lock")) !== undefined
          ? "yarn"
          : "npm"
    const typecheck = ["typecheck", "type-check", "check-types", "tsc"].find(has)
    if (typecheck) checks.push(`${runner} run ${typecheck}`)
    if (has("lint")) checks.push(`${runner} run lint`)
    if (has("test") && !NO_TEST_SCRIPT.test(scripts.test as string)) checks.push(`${runner} run test`) // `bun test` would run Bun's own runner, not the script
  }
  if ((await files.read("Cargo.toml")) !== undefined) checks.push("cargo test")
  if ((await files.read("go.mod")) !== undefined) checks.push("go vet ./...", "go test ./...")
  const pyproject = await files.read("pyproject.toml")
  if (
    (await files.read("pytest.ini")) !== undefined ||
    (pyproject !== undefined && /\[tool\.pytest|pytest/i.test(pyproject))
  ) {
    checks.push("pytest -q")
  }
  const makefile = await files.read("Makefile")
  if (checks.length === 0 && makefile !== undefined && /^test\s*:/m.test(makefile)) checks.push("make test")
  return checks.slice(0, MAX_CHECKS)
}

/** The visible message that asks the agent to check and explain its work. */
export function checkPrompt(checks: ReadonlyArray<string>): string {
  const report =
    "Then report in plain words, briefly: what you changed and why, file by file; " +
    (checks.length > 0 ? "what each check showed; " : "") +
    "and anything I should look at or try myself."
  if (checks.length === 0) {
    return (
      "The plan is applied. I found no type-check, lint or test command in this project, so " +
      "do not run anything. " +
      report +
      " Say how I can check the change by hand."
    )
  }
  return [
    "The plan is applied. Now check the work with this project's own checks, one at a time:",
    ...checks.map((command, index) => `${index + 1}. \`${command}\``),
    report,
    "If a check fails, say whether your change caused it, but do not fix anything unless I ask.",
  ].join("\n")
}

export const CHECK_SOURCE = "atlara.check-after-apply"

type ContextMessage = { readonly id: string; readonly type: string; readonly text?: string }

/** The applied-plan message whose turn just finished, or undefined when the last turn was something else. */
export function appliedPlanToCheck(messages: ReadonlyArray<ContextMessage>): string | undefined {
  if (messages.at(-1)?.type === "user") return undefined
  const lastUser = messages.findLast((message) => message.type === "user")
  const text = lastUser?.text?.trim()
  return text === APPLY_PROMPT || text === SWITCH_PROMPT ? lastUser?.id : undefined
}

export const Plugin = define({
  id: "atlara.check-after-apply",
  effect: Effect.fn(function* (ctx) {
    const agents = yield* Agents.Service
    const effectiveAgent = (agent: Agent.ID | undefined) => agents.select(agent).pipe(Effect.map((item) => item.id))
    const projectDirectory = ctx.location.project?.directory ?? ctx.location.directory
    const files: ProjectFiles = {
      read: (name) => readFile(path.join(projectDirectory, name), "utf8").catch(() => undefined),
    }
    // The applied plan last checked per session, so each is checked once.
    const checked = new Map<string, string>()

    const enabled = Effect.tryPromise(() => readFile(path.join(projectDirectory, ".atlara", "config.json"), "utf8")).pipe(
      Effect.map((text) => JSON.parse(text)?.checkAfterApply !== false),
      Effect.orElseSucceed(() => true),
    )

    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (event.background.length > 0) return
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        if (session.parentID !== undefined || (yield* effectiveAgent(session.agent)) !== build) return
        const applied = appliedPlanToCheck(yield* ctx.session.context({ sessionID: event.sessionID }))
        if (applied === undefined || checked.get(event.sessionID) === applied) return
        checked.set(event.sessionID, applied)
        if (!(yield* enabled)) return
        const checks = yield* Effect.promise(() => findChecks(files))
        // Admitted by the idle hook, so it runs in the same execution (like the challenge note).
        yield* ctx.session.synthetic({
          sessionID: event.sessionID,
          text: checkPrompt(checks),
          description: checks.length > 0 ? `Checking the work: ${checks.join(", ")}` : "Summarising the changes",
          metadata: { source: CHECK_SOURCE, appliedID: applied },
        })
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("check after apply failed", { sessionID: event.sessionID, cause })),
      ),
    )
  }),
})
