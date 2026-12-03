// ATLARA: whether the two-step first launch has been completed on this install.

import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { app } from "electron"

const file = () => path.join(app.getPath("userData"), "atlara-setup.json")

export const atlaraSetupDone = () => existsSync(file())

export function markAtlaraSetupDone() {
  mkdirSync(path.dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify({ doneAt: Date.now() }))
}
