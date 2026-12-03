// Stands in for a plugin: loaded after the process started, and takes `spawnSync` from "bun" by name.
import { spawnSync } from "bun"

export const run = (command: string[]) => spawnSync(command)
