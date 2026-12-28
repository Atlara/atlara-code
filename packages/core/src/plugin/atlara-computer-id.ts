export * as AtlaraComputerID from "./atlara-computer-id.js"

// ATLARA: a one-way code for this computer, sent only when a developer connects Atlara Cloud in the browser, so
// the free starter credits for connecting are given once per computer. It is a SHA-256 of the operating system's
// machine id with a prefix of its own: the id itself never leaves the computer and cannot be worked out from it.

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"

const run = (file: string, args: ReadonlyArray<string>) =>
  new Promise<string>((resolve) => {
    execFile(file, [...args], { timeout: 3_000, windowsHide: true }, (error, stdout) => resolve(error ? "" : stdout))
  })

/** The machine id in what each system prints, or undefined when it is not there. */
export function parse(platform: string, output: string) {
  const id =
    platform === "win32"
      ? /MachineGuid\s+REG_SZ\s+([0-9a-f-]{32,})/i.exec(output)?.[1]
      : platform === "darwin"
        ? /"IOPlatformUUID"\s*=\s*"([0-9a-f-]{32,})"/i.exec(output)?.[1]
        : /^[0-9a-f]{32}$/i.exec(output.trim())?.[0]
  return id?.toLowerCase()
}

async function read() {
  if (process.platform === "win32")
    return run(path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe"), [
      "query",
      "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
      "/v",
      "MachineGuid",
      "/reg:64",
    ])
  if (process.platform === "darwin") return run("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"])
  return readFile("/etc/machine-id", "utf8").catch(() => "")
}

export const hash = (id: string) => createHash("sha256").update(`atlara-code-computer:${id}`).digest("hex")

/** This computer's code, or undefined when the system gives no id. Never throws. */
export async function get() {
  const id = parse(process.platform, await read())
  return id ? hash(id) : undefined
}
