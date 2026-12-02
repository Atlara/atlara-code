// Copies the files the packaged extension needs from the rest of the repository, so there is one source for
// each: the licences (Apache 2.0 for Atlara Code, MIT for the OpenCode code it is built on) and the local
// profile the agent runs with when the Atlara app is running. The copies are git-ignored.
import { copyFileSync, mkdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const repo = path.resolve(here, "..", "..")

for (const name of ["LICENSE", "LICENSE-OPENCODE", "NOTICE"]) {
  copyFileSync(path.join(repo, name), path.join(here, name))
}
mkdirSync(path.join(here, "atlara"), { recursive: true })
copyFileSync(path.join(repo, "atlara", "opencode.local.json"), path.join(here, "atlara", "opencode.local.json"))
