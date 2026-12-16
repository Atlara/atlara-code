export * as ShellEnvFiles from "./env-files.js"

// ATLARA: a shell command that names an environment file (`cat .env`, `source .env.local`, `Get-Content prod.env`,
// `docker run --env-file=.env`) is checked against the agent's read rules before it runs. Every agent asks before the
// Read tool opens `*.env` and `*.env.*`, but shell commands were allowed without looking at the files they touch, so
// `cat .env` printed secrets with no prompt. The shell tool asks the same "read" permission for the paths returned
// here, so the existing rules (and a user's own) decide: `.env.example` stays allowed, `.env` asks.

import { ShellScan } from "./scan.js"
import { ShellSelect } from "./select.js"

// A path segment that ends in `env` or has `.env.` in it: `.env`, `.env.local`, `prod.env`, `app.env.json`.
const ENV_NAME = /(?:^|\.)env(?:\.|$)/i
const FILE_NAME = /^[\w.@+-]+$/
// A quoted string or a run of characters between shell punctuation (`<`, `=`, `;`, `|`, `&`, parentheses, commas).
const TOKEN = /"([^"]*)"|'([^']*)'|([^\s;&|<>()=,]+)/g

/** The words of `command` that name environment files, as written (relative or absolute). */
export function find(command: string, shell: string): string[] {
  const powershell = ShellSelect.ps(shell)
  const name = ShellSelect.name(shell)
  const scanned = powershell
    ? ShellScan.scanPowerShell(command)
    : ShellScan.scan(command, name === "bash" || name === "zsh" ? name : "posix")
  // A command the scanner cannot read is refused by the shell tool's own parse before anything runs.
  if (scanned.kind === "opaque") return []
  const found = new Set<string>()
  for (const item of scanned.commands) {
    item.words.forEach((word, index) => {
      const raw = item.rawWords[index] ?? word
      if (raw.includes("$")) {
        // A path built from a variable is not known before the command runs, but a literal file name at its end
        // still is: `"$HOME"/.env` is checked as `.env`. A name that is wholly a variable (`cat $F`) cannot be.
        const last = raw.split(/[\\/]/).pop() ?? ""
        if (last !== raw && !/[$'"`]/.test(last) && isEnvPath(last)) found.add(last)
        return
      }
      for (const candidate of candidates(word)) if (isEnvPath(candidate)) found.add(candidate)
    })
  }
  // Redirect targets (`cat < .env`) and bare assignments (`F=.env`, `$F = '.env'`) are not words, and the scanner
  // leaves a bare assignment out of its commands: read every token of the whole command text too. The file-name
  // check keeps code and prose from counting.
  for (const match of command.matchAll(TOKEN)) {
    const token = match[1] ?? match[2] ?? match[3] ?? ""
    if (token.includes("$") || token.includes("`") || !isEnvPath(token)) continue
    // Already found through a word (`"$HOME"/.env` leaves the token `/.env`): keep one entry per file name.
    if ([...found].some((item) => basename(item) === basename(token))) continue
    found.add(token)
  }
  return [...found]
}

// `--env-file=.env` and PowerShell's `-Path:.env` carry the path after the separator; quotes are already removed.
function candidates(word: string) {
  const out = [word]
  const equals = word.lastIndexOf("=")
  if (equals >= 0) out.push(word.slice(equals + 1))
  const colon = /^-[A-Za-z][\w-]*:(.+)$/.exec(word)
  if (colon) out.push(colon[1])
  return out.filter((item) => item.length > 0 && !item.startsWith("-"))
}

function basename(path: string) {
  return path.split(/[\\/]/).pop() ?? ""
}

/** Whether `path` names an environment file. A glob such as `.env*` counts, so it is checked like `.env`. */
export function isEnvPath(path: string) {
  const base = (path.split(/[\\/]/).pop() ?? "").replace(/[*?]+/g, "")
  // A file name, not the `env` command or code such as `process.env.HOME` inside a quoted script.
  if (!base.includes(".") || !FILE_NAME.test(base)) return false
  return ENV_NAME.test(base)
}

/**
 * The paths to check against read rules. A glob is checked both as the file it most plainly means and as that file's
 * variants, so a rule that allows `.env` does not let `.env*` read `.env.production`: `.env*` -> `.env`, `.env.*`.
 */
export function representatives(path: string) {
  const plain = path.replace(/[*?]+/g, "")
  return plain === path ? [path] : [plain, `${plain}.*`]
}
