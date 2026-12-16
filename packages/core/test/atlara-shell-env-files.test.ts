// ATLARA: a shell command that names an environment file is checked against the read rules, like the Read tool.
import { describe, expect, test } from "bun:test"
import { Agent } from "@opencode/schema/agent"
import { Permission } from "@opencode/core/permission"
import { ShellEnvFiles } from "@opencode/core/shell/env-files"

const bash = "/bin/bash"
const pwsh = "pwsh"

describe("ShellEnvFiles.find", () => {
  test("finds env files named by common commands", () => {
    expect(ShellEnvFiles.find("cat .env", bash)).toEqual([".env"])
    expect(ShellEnvFiles.find("source .env.local && npm start", bash)).toEqual([".env.local"])
    expect(ShellEnvFiles.find("grep KEY config/prod.env", bash)).toEqual(["config/prod.env"])
    expect(ShellEnvFiles.find("cat < .env", bash)).toEqual([".env"])
    expect(ShellEnvFiles.find("cat<.env", bash)).toEqual([".env"])
    expect(ShellEnvFiles.find('sort < ".env.local"', bash)).toEqual([".env.local"])
    expect(ShellEnvFiles.find("cat '.env'", bash)).toEqual([".env"])
    expect(ShellEnvFiles.find("docker run --env-file=.env app", bash)).toEqual([".env"])
    expect(ShellEnvFiles.find("cat .env*", bash)).toEqual([".env*"])
    // Paths built from variables: the literal file name at the end, or the assignment that names the file.
    expect(ShellEnvFiles.find('cat "$HOME"/.env', bash)).toEqual([".env"])
    expect(ShellEnvFiles.find("cat ${ROOT}/config/.env.local", bash)).toEqual([".env.local"])
    expect(ShellEnvFiles.find("F=.env && cat $F", bash)).toEqual([".env"])
  })

  test("finds env files in PowerShell", () => {
    expect(ShellEnvFiles.find("Get-Content .env", pwsh)).toEqual([".env"])
    expect(ShellEnvFiles.find("Get-Content -Path:.env.local", pwsh)).toEqual([".env.local"])
    expect(ShellEnvFiles.find("type .\\.env", pwsh)).toEqual([".\\.env"])
  })

  test("leaves commands without env files alone", () => {
    expect(ShellEnvFiles.find("env NODE_ENV=test bun test", bash)).toEqual([])
    expect(ShellEnvFiles.find("python -m venv env", bash)).toEqual([])
    expect(ShellEnvFiles.find("ls src/environment.ts", bash)).toEqual([])
    expect(ShellEnvFiles.find("cat .envrc", bash)).toEqual([])
    expect(ShellEnvFiles.find(`node -e "console.log(process.env.HOME)"`, bash)).toEqual([])
    expect(ShellEnvFiles.find('cat "$FILE"', bash)).toEqual([])
    expect(ShellEnvFiles.find("git status", bash)).toEqual([])
  })
})

describe("default read rules", () => {
  const rules = Agent.Info.default(Agent.ID.make("build")).permissions
  const effect = (resource: string) => Permission.evaluate("read", resource, rules).effect

  test("ask for the env files the shell names", () => {
    for (const file of [".env", ".env.local", "config/.env", "config/prod.env", "C:/repo/.env"])
      for (const path of ShellEnvFiles.representatives(file)) expect(effect(path)).toBe("ask")
    expect(ShellEnvFiles.representatives(".env*")).toEqual([".env", ".env.*"])
  })

  test("a glob is not let through by a rule that allows only .env", () => {
    const allowEnv = [...rules, { action: "read", resource: ".env", effect: "allow" as const }]
    const effects = ShellEnvFiles.representatives(".env*").map(
      (path) => Permission.evaluate("read", path, allowEnv).effect,
    )
    expect(effects).toEqual(["allow", "ask"])
  })

  test("still allow the example file", () => {
    expect(effect(".env.example")).toBe("allow")
    expect(effect("config/.env.example")).toBe("allow")
  })
})
