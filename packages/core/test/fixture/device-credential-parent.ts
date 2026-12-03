// Stands in for an Atlara Code process: started with a fake key in ATLARA_API_KEY, it takes it as the real
// entry points do, then starts a program every way this process or a plugin in it can, and prints what each
// one saw. It has to be its own process: what Bun hands a child by default is what Bun was started with.
// The "bun" module is already loaded when the plugin below asks for it.
import "bun"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { spawn as spawnTerminal } from "../../src/pty/pty.bun"

DeviceCredential.take()

const directory = process.argv[2]!
const report = path.join(import.meta.dir, "device-credential-report.cjs")
const command = (name: string) => [process.execPath, report, path.join(directory, name)]
const [executable, ...args] = command("node-child-process")

execFileSync(executable!, args)
await Bun.spawn(command("bun-spawn")).exited
await Bun.spawn({ cmd: command("bun-spawn-object") }).exited
Bun.spawnSync(command("bun-spawn-sync"))
const plugin = await import("./device-credential-plugin")
plugin.run(command("bun-import"))
await Bun.$`${command("bun-shell")}`.quiet()
// As Pty.create does: this process's environment, handed to the terminal library.
const terminal = command("terminal")
const pty = spawnTerminal(terminal[0]!, terminal.slice(1), {
  name: "xterm-256color",
  cwd: directory,
  env: { ...process.env } as Record<string, string>,
})
pty.onData(() => {})
await new Promise((resolve) => pty.onExit(resolve))

const children = [
  "node-child-process",
  "bun-spawn",
  "bun-spawn-object",
  "bun-spawn-sync",
  "bun-import",
  "bun-shell",
  "terminal",
]
console.log(
  JSON.stringify({
    children: Object.fromEntries(children.map((name) => [name, readFileSync(path.join(directory, name), "utf8")])),
    own: DeviceCredential.key() ?? null,
    server: DeviceCredential.forServer(),
  }),
)
process.exit(0)
